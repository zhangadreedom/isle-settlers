//! `isle-server admin`: what the person running a server needs to do about
//! players. Works on the data directory, also while the server is running
//! (SQLite and a file lock keep the two apart); there is no way to reach it
//! over the network.

use std::fmt::Write;
use std::path::{Path, PathBuf};

use rusqlite::{TransactionBehavior, params};

use crate::account_store::{
    Account, AccountStore, AccountStoreError, DB_FILE_NAME, is_banned, is_unique_violation,
    now_secs,
};
use crate::daily::{DailyArchive, civil_from_days, valid_date_key};
use crate::rating::Skill;
use crate::{accounts, ids, ranking};

pub const USAGE: &str = "\
usage: isle-server admin [--data-dir DIR] COMMAND

  list [TEXT]               accounts, or those whose name contains TEXT
  show NAME                 one account with its latest ranked games
  ban NAME                  log out everywhere and refuse to log in again;
                            also leaves the leaderboard
  unban NAME
  rename OLD NEW            the player logs in with the new name from then on
  reset-password NAME       set a random password, print it and log out
                            everywhere
  remove-match ID [--yes]   take back a ranked game and work out all ratings
                            again without it
  remove-daily DATE NAME [--yes]
                            remove a daily challenge result (YYYY-MM-DD)

The remove commands only show what they would do without --yes; what they
remove cannot be restored. ISLE_DATA_DIR is used without --data-dir. Run it as
the user the server runs as.";

/// Ranked games listed by `show`.
const SHOWN_MATCHES: u32 = 20;

/// Runs one command line (without `isle-server admin`) and returns what to
/// print.
pub fn run(args: &[String], default_dir: Option<PathBuf>) -> Result<String, String> {
    let mut dir = default_dir;
    let mut yes = false;
    let mut words: Vec<&str> = Vec::new();
    let mut it = args.iter();
    while let Some(arg) = it.next() {
        match arg.as_str() {
            "--data-dir" => dir = Some(it.next().ok_or("missing value for --data-dir")?.into()),
            "--yes" => yes = true,
            "-h" | "--help" => return Ok(USAGE.into()),
            flag if flag.starts_with("--") => return Err(format!("unknown flag {flag}\n\n{USAGE}")),
            word => words.push(word),
        }
    }
    if words.is_empty() {
        return Err(USAGE.into());
    }
    let dir = dir.ok_or("no data directory: pass --data-dir or set ISLE_DATA_DIR")?;
    let admin = Admin::open(&dir)?;
    match words[..] {
        ["list"] => admin.list(""),
        ["list", text] => admin.list(text),
        ["show", name] => admin.show(name),
        ["ban", name] => admin.set_banned(name, true),
        ["unban", name] => admin.set_banned(name, false),
        ["rename", old, new] => admin.rename(old, new),
        ["reset-password", name] => admin.reset_password(name),
        ["remove-match", id] => admin.remove_match(id, yes),
        ["remove-daily", date, name] => admin.remove_daily(date, name, yes),
        _ => Err(format!("cannot make sense of {:?}\n\n{USAGE}", words.join(" "))),
    }
}

struct Admin {
    store: AccountStore,
    daily: DailyArchive,
}

fn text(e: AccountStoreError) -> String {
    e.to_string()
}

fn sql(e: rusqlite::Error) -> String {
    text(e.into())
}

/// `2026-12-23 13:05` (UTC).
fn time(unix: i64) -> String {
    let (y, m, d) = civil_from_days(unix.div_euclid(86_400));
    let secs = unix.rem_euclid(86_400);
    format!("{y:04}-{m:02}-{d:02} {:02}:{:02}", secs / 3600, secs / 60 % 60)
}

impl Admin {
    fn open(dir: &Path) -> Result<Admin, String> {
        // Opening creates a missing database, which would hide a wrong path.
        if !dir.join(DB_FILE_NAME).is_file() {
            return Err(format!("no accounts in {} (wrong --data-dir?)", dir.display()));
        }
        Ok(Admin {
            store: AccountStore::open(dir).map_err(text)?,
            daily: DailyArchive::new(Some(dir)),
        })
    }

    fn find(&self, name: &str) -> Result<Account, String> {
        self.store
            .find_account(name)
            .map_err(text)?
            .ok_or_else(|| format!("no account called {name:?}"))
    }

    fn list(&self, filter: &str) -> Result<String, String> {
        let conn = self.store.lock();
        let mut stmt = conn
            .prepare(
                "SELECT a.username, a.created_at, r.mu, r.sigma, coalesce(r.games, 0),
                        EXISTS (SELECT 1 FROM bans b WHERE b.account_id = a.id)
                 FROM accounts a LEFT JOIN ratings r ON r.account_id = a.id
                 WHERE instr(a.username, lower(?1)) > 0 ORDER BY a.username",
            )
            .map_err(sql)?;
        let mut rows = stmt.query(params![filter]).map_err(sql)?;
        let mut out = format!(
            "{:<32}  {:<16}  {:>6}  {:>5}\n",
            "NAME", "CREATED (UTC)", "RATING", "GAMES"
        );
        let mut count = 0;
        while let Some(r) = rows.next().map_err(sql)? {
            let name: String = r.get(0).map_err(sql)?;
            let created: i64 = r.get(1).map_err(sql)?;
            let mu: Option<f64> = r.get(2).map_err(sql)?;
            let sigma: Option<f64> = r.get(3).map_err(sql)?;
            let games: u32 = r.get(4).map_err(sql)?;
            let banned: bool = r.get(5).map_err(sql)?;
            let rating = match (mu, sigma) {
                (Some(mu), Some(sigma)) => Skill { mu, sigma }.display().to_string(),
                _ => "-".into(),
            };
            let _ = writeln!(
                out,
                "{name:<32}  {:<16}  {rating:>6}  {games:>5}{}",
                time(created),
                if banned { "  banned" } else { "" }
            );
            count += 1;
        }
        let _ = write!(out, "{count} account(s)");
        Ok(out)
    }

    fn show(&self, name: &str) -> Result<String, String> {
        let account = self.find(name)?;
        let profile = self
            .store
            .profile(&account.username, 0, SHOWN_MATCHES)
            .map_err(text)?
            .ok_or("the account is gone")?;
        let (banned, sessions): (bool, u32) = {
            let conn = self.store.lock();
            let sessions = conn
                .query_row(
                    "SELECT count(*) FROM sessions WHERE account_id = ?1 AND expires_at > ?2",
                    params![account.id, now_secs()],
                    |r| r.get(0),
                )
                .map_err(sql)?;
            (is_banned(&conn, account.id).map_err(text)?, sessions)
        };
        let mut out = format!(
            "{}{}\ncreated {} UTC, logged in on {sessions} device(s)\n\
             rating {}, {} ranked game(s), {} won",
            account.username,
            if banned { " (banned)" } else { "" },
            time(account.created_at),
            profile.rating,
            profile.games,
            profile.wins,
        );
        if !profile.recent.is_empty() {
            let _ = write!(
                out,
                "\n\n{:<8}  {:<16}  {:<7}  {:>6}  RATING",
                "MATCH", "FINISHED (UTC)", "PLACE", "POINTS"
            );
            for m in &profile.recent {
                let _ = write!(
                    out,
                    "\n{:<8}  {:<16}  {:<7}  {:>6}  {} -> {}",
                    m.id,
                    time(m.finished_at),
                    format!("{} of {}", m.place, m.seats),
                    m.points,
                    m.before,
                    m.after
                );
            }
        }
        Ok(out)
    }

    fn set_banned(&self, name: &str, ban: bool) -> Result<String, String> {
        let account = self.find(name)?;
        let mut conn = self.store.lock();
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(sql)?;
        let changed = if ban {
            tx.execute(
                "INSERT INTO bans (account_id, banned_at) VALUES (?1, ?2) ON CONFLICT DO NOTHING",
                params![account.id, now_secs()],
            )
        } else {
            tx.execute("DELETE FROM bans WHERE account_id = ?1", params![account.id])
        }
        .map_err(sql)?;
        if ban {
            tx.execute(
                "DELETE FROM sessions WHERE account_id = ?1",
                params![account.id],
            )
            .map_err(sql)?;
        }
        tx.commit().map_err(sql)?;
        let name = account.username;
        Ok(match (ban, changed > 0) {
            (true, true) => format!(
                "{name} is banned and logged out. A game they are in can be finished, unrated."
            ),
            (true, false) => format!("{name} was already banned"),
            (false, true) => format!("{name} may log in again"),
            (false, false) => format!("{name} was not banned"),
        })
    }

    fn rename(&self, old: &str, new: &str) -> Result<String, String> {
        let account = self.find(old)?;
        let new = accounts::normalize_username(new).map_err(|e| e.to_string())?;
        let result = self.store.lock().execute(
            "UPDATE accounts SET username = ?2 WHERE id = ?1",
            params![account.id, new],
        );
        match result {
            Ok(_) => {}
            Err(e) if is_unique_violation(&e) => return Err(format!("{new} is already taken")),
            Err(e) => return Err(sql(e)),
        }
        let old = account.username;
        // Daily boards keep names, not account ids.
        self.daily
            .edit(|by_date| {
                let mut changed = false;
                for e in by_date.values_mut().flatten() {
                    if e.registered && e.player_name == old {
                        e.player_name.clone_from(&new);
                        changed = true;
                    }
                }
                (changed, ())
            })
            .map_err(|e| format!("renamed, but the daily boards could not be updated: {e}"))?;
        Ok(format!(
            "{old} is now {new} and logs in with that name. Rooms that are open show the old name."
        ))
    }

    fn reset_password(&self, name: &str) -> Result<String, String> {
        let account = self.find(name)?;
        let password = format!("{}-{}", ids::room_id(), ids::room_id());
        self.store
            .reset_password(account.id, &password)
            .map_err(text)?;
        Ok(format!(
            "New password of {}: {password}\nThey are logged out everywhere and should change it \
             after logging in.",
            account.username
        ))
    }

    fn remove_match(&self, id: &str, yes: bool) -> Result<String, String> {
        let id = id.to_ascii_uppercase();
        let mut conn = self.store.lock();
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(sql)?;
        let before = players(&tx, &id)?;
        if before.is_empty() {
            return Err(format!("no ranked game {id}"));
        }
        let mut out = format!("Ranked game {id}:");
        for p in &before {
            let _ = write!(out, "\n  {} finished {} with {} points", p.name, p.place, p.points);
        }
        if !yes {
            out.push_str("\nNothing changed. Add --yes to remove it for good.");
            return Ok(out);
        }
        tx.execute("DELETE FROM matches WHERE id = ?1", params![id])
            .map_err(sql)?;
        // A room that is still open must not record the game again.
        tx.execute(
            "INSERT INTO removed_matches (id, removed_at) VALUES (?1, ?2) ON CONFLICT DO NOTHING",
            params![id, now_secs()],
        )
        .map_err(sql)?;
        ranking::recompute(&tx).map_err(text)?;
        tx.commit().map_err(sql)?;
        drop(conn);
        out.push_str("\nRemoved. Ratings now:");
        for p in &before {
            let rating = self.store.seat_rating(p.account_id, 0).map_err(text)?;
            let _ = write!(out, "\n  {} {} -> {}", p.name, p.rating, rating.rating);
        }
        Ok(out)
    }

    fn remove_daily(&self, date: &str, name: &str, yes: bool) -> Result<String, String> {
        if !valid_date_key(date) {
            return Err(format!("{date:?} is not a date like 2026-12-23"));
        }
        let wanted = name.to_lowercase();
        let found = self
            .daily
            .edit(|by_date| {
                let mut found = Vec::new();
                if let Some(list) = by_date.get_mut(date) {
                    list.retain(|e| {
                        let hit = e.player_name.to_lowercase() == wanted;
                        if hit {
                            found.push(format!(
                                "  {} ({}): {} in {} turns with {} points",
                                e.player_name,
                                if e.registered { "account" } else { "guest" },
                                if e.won { "won" } else { "lost" },
                                e.turns,
                                e.points
                            ));
                        }
                        !(hit && yes)
                    });
                }
                (yes && !found.is_empty(), found)
            })
            .map_err(|e| format!("could not change the daily boards: {e}"))?;
        if found.is_empty() {
            return Err(format!("no result of {name:?} on {date}"));
        }
        Ok(format!(
            "Daily challenge {date}:\n{}\n{}",
            found.join("\n"),
            if yes {
                "Removed."
            } else {
                "Nothing changed. Add --yes to remove it for good."
            }
        ))
    }
}

struct Player {
    account_id: i64,
    name: String,
    place: u8,
    points: u8,
    /// Current rating.
    rating: i32,
}

fn players(tx: &rusqlite::Connection, id: &str) -> Result<Vec<Player>, String> {
    tx.prepare(
        "SELECT a.id, a.username, mp.place, mp.points, r.mu, r.sigma
         FROM match_players mp JOIN accounts a ON a.id = mp.account_id
              JOIN ratings r ON r.account_id = a.id
         WHERE mp.match_id = ?1 ORDER BY mp.place, mp.seat",
    )
    .map_err(sql)?
    .query_map(params![id], |r| {
        Ok(Player {
            account_id: r.get(0)?,
            name: r.get(1)?,
            place: r.get(2)?,
            points: r.get(3)?,
            rating: Skill {
                mu: r.get(4)?,
                sigma: r.get(5)?,
            }
            .display(),
        })
    })
    .map_err(sql)?
    .collect::<Result<_, _>>()
    .map_err(sql)
}
