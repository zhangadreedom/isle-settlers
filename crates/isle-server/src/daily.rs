//! Anti-cheat Global Daily Challenge leaderboard (`GET /api/daily`, `POST /api/daily`).
//!
//! Every score submission includes a full deterministic [`isle_proto::ReplayRecord`].
//! The server replays the game from `(config, seed, actions)` before accepting
//! any entry, computing `won`, `turns` and `points` directly from the verified
//! final [`isle_core::GameState`].

use std::cmp::{Ordering, Reverse};
use std::collections::HashMap;
use std::fs::{File, OpenOptions};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{SystemTime, UNIX_EPOCH};

use axum::Router;
use axum::extract::{RawQuery, Request, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use isle_core::{GameConfig, Phase, Scenario};
use isle_proto::account::ApiError;
use isle_proto::daily::{DailyLeaderboard, DailyScoreEntry, DailySubmitRequest};
use isle_proto::net::{BotLevel, clean_name};
use serde::{Deserialize, Serialize};

use crate::AppState;
use crate::auth::bearer;

/// Rotating scenario pool matching `DAILY_SCENARIO_ROTATION` in `web/src/game/daily.ts`.
pub const DAILY_SCENARIO_ROTATION: [Scenario; 8] = [
    Scenario::Classic,
    Scenario::Archipelago,
    Scenario::FogIslands,
    Scenario::FourIslands,
    Scenario::Citadels,
    Scenario::Fishermen,
    Scenario::Caravans,
    Scenario::Explorers,
];

/// Maximum request body size for `POST /api/daily` (full `ReplayRecord`).
const MAX_DAILY_BODY: usize = 256 * 1024;
/// Maximum entries returned in `DailyLeaderboard`.
const TOP_LIMIT: usize = 50;
/// Maximum deduplicated entries retained per date key.
const MAX_STORED_PER_DATE: usize = 500;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredDailyEntry {
    pub player_name: String,
    pub registered: bool,
    pub won: bool,
    pub turns: u32,
    pub points: u8,
    pub submitted_at: u64,
}

type ByDate = HashMap<String, Vec<StoredDailyEntry>>;

/// The boards of every day, in memory and in `<data dir>/daily.json`. The
/// file may also be edited by `isle-server admin` while the server runs, so
/// it is read again whenever somebody else has replaced it.
pub struct DailyArchive {
    file: Option<PathBuf>,
    boards: Mutex<Boards>,
}

#[derive(Default)]
struct Boards {
    by_date: ByDate,
    /// The file as last read or written here.
    seen: Option<Stamp>,
}

type Stamp = (SystemTime, u64);

fn stamp(path: &Path) -> Option<Stamp> {
    let meta = std::fs::metadata(path).ok()?;
    Some((meta.modified().ok()?, meta.len()))
}

impl Boards {
    /// Reads the file if it is not the one seen last.
    fn refresh(&mut self, path: &Path) {
        let now = stamp(path);
        if now.is_none() || now == self.seen {
            return;
        }
        self.seen = now;
        match std::fs::read(path)
            .map_err(|e| e.to_string())
            .and_then(|bytes| serde_json::from_slice::<ByDate>(&bytes).map_err(|e| e.to_string()))
        {
            Ok(loaded) => {
                self.by_date = loaded;
                for list in self.by_date.values_mut() {
                    list.sort_by(cmp_entries);
                }
            }
            Err(e) => tracing::warn!("could not load {}: {e}", path.display()),
        }
    }

    fn write(&mut self, path: &Path) -> io::Result<()> {
        let bytes = serde_json::to_vec(&self.by_date).map_err(io::Error::other)?;
        let tmp = path.with_extension("json.tmp");
        std::fs::write(&tmp, bytes)?;
        std::fs::rename(&tmp, path)?;
        self.seen = stamp(path);
        Ok(())
    }
}

/// Keeps other processes from changing `file` until the result is dropped.
fn lock_against_others(file: &Path) -> io::Result<File> {
    let path = file.with_extension("lock");
    let lock = OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(&path)
        // Made by another user: reading is enough to lock it.
        .or_else(|_| File::open(&path))?;
    lock.lock()?;
    Ok(lock)
}

fn parse_date_key(s: &str) -> Option<(i32, u8, u8)> {
    let b = s.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' {
        return None;
    }
    if !b[0..4].iter().all(u8::is_ascii_digit)
        || !b[5..7].iter().all(u8::is_ascii_digit)
        || !b[8..10].iter().all(u8::is_ascii_digit)
    {
        return None;
    }
    let year = std::str::from_utf8(&b[0..4]).ok()?.parse::<i32>().ok()?;
    let month = (b[5] - b'0') * 10 + (b[6] - b'0');
    let day = (b[8] - b'0') * 10 + (b[9] - b'0');
    let is_leap = (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
    let max_day = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if is_leap => 29,
        2 => 28,
        _ => return None,
    };
    (1..=max_day).contains(&day).then_some((year, month, day))
}

/// Validates strict calendar `YYYY-MM-DD` format (length 10).
pub fn valid_date_key(s: &str) -> bool {
    parse_date_key(s).is_some()
}

/// Proleptic Gregorian days since `1970-01-01` (`Math.floor(Date.UTC(y, m - 1, d) / 86_400_000)`).
fn days_from_civil(year: i32, month: u8, day: u8) -> i64 {
    let y = year as i64 - i64::from(month <= 2);
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = (y - era * 400) as u64;
    let m = month as u64;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + day as u64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe as i64 - 719_468
}

/// The calendar date of a day counted from `1970-01-01` (the inverse of
/// [`days_from_civil`]).
pub(crate) fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let month = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (yoe + era * 400 + i64::from(month <= 2), month, day)
}

/// Deterministic 31-bit seed matching `hashDailyKey(dateKey)` in `web/src/game/daily.ts`.
pub fn daily_seed(date_key: &str) -> u64 {
    let mut h: u32 = 0x811c_9dc5;
    for &b in b"isle-daily:".iter().chain(date_key.as_bytes()) {
        h ^= b as u32;
        h = h.wrapping_mul(0x0100_0193);
    }
    h ^= h >> 16;
    h = h.wrapping_mul(0x85eb_ca6b);
    h ^= h >> 13;
    h = h.wrapping_mul(0xc2b2_ae35);
    h ^= h >> 16;
    let s = h >> 1;
    if s == 0 { 1 } else { s as u64 }
}

/// Canonical `(seed, config, bot_level)` expected for `date_key`'s global Daily Challenge.
pub fn expected_daily_spec(date_key: &str) -> Option<(u64, GameConfig, BotLevel)> {
    let (year, month, day) = parse_date_key(date_key)?;
    let epoch_day = days_from_civil(year, month, day);
    let dow = (epoch_day + 4).rem_euclid(7); // 0 = Sun .. 6 = Sat
    let is_weekend = dow == 0 || dow == 6;
    let rot_idx = epoch_day.rem_euclid(DAILY_SCENARIO_ROTATION.len() as i64) as usize;
    let scenario = DAILY_SCENARIO_ROTATION[rot_idx];
    let config = GameConfig {
        num_players: 4,
        victory_points: scenario.victory_points(),
        balanced_board: true,
        scenario,
        friendly_robber: true,
        paired_turns: false,
        event_deck: true,
        custom_map: None,
    };
    let bot_level = if is_weekend {
        BotLevel::Hard
    } else {
        BotLevel::Normal
    };
    Some((daily_seed(date_key), config, bot_level))
}

fn cmp_entries(a: &StoredDailyEntry, b: &StoredDailyEntry) -> Ordering {
    b.won
        .cmp(&a.won)
        .then_with(|| a.turns.cmp(&b.turns))
        .then_with(|| b.points.cmp(&a.points))
        .then_with(|| a.submitted_at.cmp(&b.submitted_at))
}

fn is_better_run(candidate: &StoredDailyEntry, existing: &StoredDailyEntry) -> bool {
    (candidate.won, Reverse(candidate.turns), candidate.points)
        > (existing.won, Reverse(existing.turns), existing.points)
}

fn to_leaderboard(date_key: &str, entries: &[StoredDailyEntry]) -> DailyLeaderboard {
    DailyLeaderboard {
        date_key: date_key.to_owned(),
        entries: entries
            .iter()
            .take(TOP_LIMIT)
            .enumerate()
            .map(|(i, e)| DailyScoreEntry {
                rank: i as u32 + 1,
                player_name: e.player_name.clone(),
                registered: e.registered,
                won: e.won,
                turns: e.turns,
                points: e.points,
                submitted_at: e.submitted_at,
            })
            .collect(),
    }
}

impl DailyArchive {
    pub fn new(data_dir: Option<&Path>) -> DailyArchive {
        let file = data_dir.map(|d| d.join("daily.json"));
        let mut boards = Boards::default();
        if let Some(path) = &file {
            boards.refresh(path);
        }
        DailyArchive {
            file,
            boards: Mutex::new(boards),
        }
    }

    pub fn leaderboard(&self, date_key: &str) -> DailyLeaderboard {
        let mut boards = self.boards.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(path) = &self.file {
            boards.refresh(path);
        }
        let list = boards.by_date.get(date_key).map_or(&[][..], Vec::as_slice);
        to_leaderboard(date_key, list)
    }

    /// Runs `change`, which returns whether it changed anything, and saves
    /// the boards if so. Blocks on the disk.
    pub(crate) fn edit<T>(&self, change: impl FnOnce(&mut ByDate) -> (bool, T)) -> io::Result<T> {
        let mut boards = self.boards.lock().unwrap_or_else(PoisonError::into_inner);
        let Some(path) = &self.file else {
            return Ok(change(&mut boards.by_date).1);
        };
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let _lock = lock_against_others(path)?;
        boards.refresh(path);
        let (changed, result) = change(&mut boards.by_date);
        if changed {
            boards.write(path)?;
        }
        Ok(result)
    }

    /// Adds a run (a player keeps only their best one per day) and returns
    /// the day's board.
    pub async fn submit(
        self: &Arc<Self>,
        date_key: String,
        entry: StoredDailyEntry,
    ) -> DailyLeaderboard {
        let me = self.clone();
        let work = move || {
            let saved = me.edit(|by_date| {
                let list = by_date.entry(date_key.clone()).or_default();
                (add_entry(list, entry), ())
            });
            if let Err(e) = saved {
                tracing::error!("could not save the daily boards: {e}");
            }
            me.leaderboard(&date_key)
        };
        tokio::task::spawn_blocking(work)
            .await
            .expect("saving a run does not panic")
    }
}

/// Whether the board changed.
fn add_entry(list: &mut Vec<StoredDailyEntry>, entry: StoredDailyEntry) -> bool {
    let canon = entry.player_name.to_lowercase();
    match list
        .iter_mut()
        .find(|e| e.registered == entry.registered && e.player_name.to_lowercase() == canon)
    {
        Some(existing) if is_better_run(&entry, existing) => *existing = entry,
        Some(_) => return false,
        None => list.push(entry),
    }
    list.sort_by(cmp_entries);
    list.truncate(MAX_STORED_PER_DATE);
    true
}

pub fn routes() -> Router<AppState> {
    Router::new().route("/api/daily", get(get_daily).post(post_daily))
}

fn json_err(status: StatusCode, code: &str) -> Response {
    (
        status,
        [(header::CACHE_CONTROL, HeaderValue::from_static("no-store"))],
        axum::Json(ApiError { error: code.into() }),
    )
        .into_response()
}

fn json_ok<T: Serialize>(body: &T) -> Response {
    (
        StatusCode::OK,
        [(header::CACHE_CONTROL, HeaderValue::from_static("no-store"))],
        axum::Json(body),
    )
        .into_response()
}

async fn get_daily(
    State(state): State<AppState>,
    RawQuery(query): RawQuery,
) -> Response {
    let date = query
        .as_deref()
        .unwrap_or("")
        .split('&')
        .filter_map(|kv| kv.split_once('='))
        .find_map(|(k, v)| (k == "date").then_some(v));
    let Some(date) = date.filter(|d| valid_date_key(d)) else {
        return json_err(StatusCode::BAD_REQUEST, "BadDate");
    };
    json_ok(&state.registry.daily().leaderboard(date))
}

async fn post_daily(
    State(state): State<AppState>,
    headers: HeaderMap,
    req: Request,
) -> Response {
    let Ok(body) = axum::body::to_bytes(req.into_body(), MAX_DAILY_BODY).await else {
        return json_err(StatusCode::BAD_REQUEST, "BadRequest");
    };
    let Ok(submit) = serde_json::from_slice::<DailySubmitRequest>(&body) else {
        return json_err(StatusCode::BAD_REQUEST, "BadRequest");
    };
    let Some((expected_seed, expected_config, expected_bot)) =
        expected_daily_spec(&submit.date_key)
    else {
        return json_err(StatusCode::BAD_REQUEST, "BadDate");
    };
    if submit.seat != 0 {
        return json_err(StatusCode::BAD_REQUEST, "InvalidSeat");
    }
    if submit.replay.seed != expected_seed.to_string()
        || submit.replay.config != expected_config
        || submit.replay.players.len() != expected_config.num_players as usize
        || submit.replay.players[0].bot.is_some()
        || submit.replay.players[1..]
            .iter()
            .any(|p| p.bot != Some(expected_bot))
    {
        return json_err(StatusCode::BAD_REQUEST, "DailyMismatch");
    }
    let replay = submit.replay;
    let verified = tokio::task::spawn_blocking(move || {
        let final_state = replay.play(|_, _, _, _| {})?;
        if final_state.phase != Phase::GameOver
            || final_state.winner.is_none()
            || final_state.check_invariants().is_err()
        {
            return Err(isle_proto::ReplayError::Config);
        }
        Ok(final_state)
    })
    .await;
    let Ok(Ok(final_state)) = verified else {
        return json_err(StatusCode::BAD_REQUEST, "InvalidReplay");
    };

    let won = final_state.winner == Some(submit.seat);
    let turns = final_state.turn;
    let points = final_state.victory_points(submit.seat);

    let (player_name, registered) = match (&state.accounts, bearer(&headers)) {
        (Some(accounts), Some(token)) => match accounts.session(token).await {
            Ok(Some(session)) => (session.account.username, true),
            _ => (
                clean_name(&submit.player_name).unwrap_or_else(|| "Settler".into()),
                false,
            ),
        },
        _ => (
            clean_name(&submit.player_name).unwrap_or_else(|| "Settler".into()),
            false,
        ),
    };

    let submitted_at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();

    let board = state
        .registry
        .daily()
        .submit(
            submit.date_key,
            StoredDailyEntry {
                player_name,
                registered,
                won,
                turns,
                points,
                submitted_at,
            },
        )
        .await;
    json_ok(&board)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_convert_both_ways() {
        for (days, date) in [
            (0, (1970, 1, 1)),
            (11_016, (2000, 2, 29)),
            (11_017, (2000, 3, 1)),
            (20_785, (2026, 11, 28)),
            (-1, (1969, 12, 31)),
        ] {
            assert_eq!(civil_from_days(days), date);
            let (y, m, d) = date;
            assert_eq!(days_from_civil(y as i32, m as u8, d as u8), days);
        }
    }

    #[test]
    fn daily_seed_and_rotation_match_web_client() {
        // Verified against `getDailyChallenge()` in `web/src/game/daily.ts`:
        // 2026-11-28 is Saturday (weekend -> Hard MCTS), epochDay = 20785, 20785 % 8 = 1 (Archipelago, 12 VP).
        let (seed, cfg, bot) = expected_daily_spec("2026-11-28").unwrap();
        assert_eq!(seed, 1_149_929_613);
        assert_eq!(cfg.scenario, Scenario::Archipelago);
        assert_eq!(cfg.victory_points, 12);
        assert_eq!(cfg.num_players, 4);
        assert!(cfg.friendly_robber);
        assert!(cfg.event_deck);
        assert_eq!(bot, BotLevel::Hard);

        // 2026-12-09 is Wednesday (weekday -> Normal Greedy), epochDay = 20796, 20796 % 8 = 4 (Citadels, 13 VP).
        let (seed2, cfg2, bot2) = expected_daily_spec("2026-12-09").unwrap();
        assert_eq!(seed2, 2_025_597_728);
        assert_eq!(cfg2.scenario, Scenario::Citadels);
        assert_eq!(cfg2.victory_points, 13);
        assert_eq!(bot2, BotLevel::Normal);

        // Leap year validation.
        assert!(valid_date_key("2024-02-29"));
        assert!(!valid_date_key("2026-02-29"));
        assert!(!valid_date_key("2026-04-31"));
    }
}
