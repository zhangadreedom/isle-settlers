//! `isle-server admin` on the data directory of a running server.

mod common;

use std::net::SocketAddr;
use std::path::{Path, PathBuf};

use common::*;
use isle_server::ServerConfig;
use isle_server::account_store::{AccountStore, AccountStoreConfig, AccountStoreError};
use isle_server::daily::StoredDailyEntry;
use isle_server::ranking::MatchEntry;
use serde_json::{Value, json};

const PW: &str = "correct horse battery";

fn config(dir: PathBuf) -> ServerConfig {
    ServerConfig {
        data_dir: Some(dir),
        auth_burst: 0,
        placement_games: 1,
        ..fast_config()
    }
}

fn admin(dir: &Path, line: &str) -> Result<String, String> {
    let args: Vec<String> = line.split(' ').map(str::to_owned).collect();
    isle_server::admin::run(&args, Some(dir.to_owned()))
}

async fn post(addr: SocketAddr, path: &str, name: &str, password: &str) -> (u16, Value) {
    let body = json!({ "username": name, "password": password }).to_string();
    let (status, _, body) = http(addr, "POST", path, &[], Some(&body)).await;
    (status, serde_json::from_str(&body).unwrap())
}

async fn register(addr: SocketAddr, name: &str) -> String {
    let (status, body) = post(addr, "/api/accounts", name, PW).await;
    assert_eq!(status, 201, "{body}");
    body["token"].as_str().unwrap().to_owned()
}

async fn login(addr: SocketAddr, name: &str, password: &str) -> (u16, Value) {
    let (status, body) = post(addr, "/api/sessions", name, password).await;
    (status, body["error"].clone())
}

async fn session(addr: SocketAddr, token: &str) -> (u16, String) {
    let auth = format!("Bearer {token}");
    let headers = [("Authorization", auth.as_str())];
    let (status, _, body) = http(addr, "GET", "/api/session", &headers, None).await;
    (status, body)
}

#[tokio::test]
async fn needs_an_existing_data_directory() {
    let dir = temp_dir("admin-none");
    let err = admin(&dir, "list").unwrap_err();
    assert!(err.contains("no accounts in"), "{err}");
    assert!(!dir.exists());
    assert!(isle_server::admin::run(&["list".into()], None).is_err());
    assert!(admin(&dir, "--help").unwrap().contains("remove-match"));
}

#[tokio::test]
async fn banned_players_are_out_until_unbanned() {
    let dir = temp_dir("admin-ban");
    let server = Server::start(config(dir.clone())).await;
    let addr = server.addr;
    let ann = register(addr, "ann").await;
    let ben = register(addr, "ben").await;
    assert_eq!(session(addr, &ann).await.0, 200);

    admin(&dir, "ban ANN").unwrap();
    assert!(admin(&dir, "ban ann").unwrap().contains("already"));
    assert_eq!(session(addr, &ann).await.0, 401);
    assert_eq!(login(addr, "ann", PW).await, (403, json!("AccountBanned")));
    // Whoever does not know the password learns nothing.
    assert_eq!(
        login(addr, "ann", "wrong password!").await,
        (401, json!("InvalidCredentials"))
    );
    let c = Client::create_as(addr, 3, "Ann", Some(&ann)).await;
    assert_eq!(c.errors, ["SessionExpired"]);
    assert_eq!(session(addr, &ben).await.0, 200);
    assert!(admin(&dir, "list").unwrap().contains("banned"));
    assert!(admin(&dir, "show ann").unwrap().contains("(banned)"));

    admin(&dir, "unban ann").unwrap();
    assert_eq!(login(addr, "ann", PW).await.0, 200);
    assert!(admin(&dir, "ban nobody").unwrap_err().contains("no account"));
    server.stop().await;
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn renames_and_password_resets() {
    let dir = temp_dir("admin-rename");
    let server = Server::start(config(dir.clone())).await;
    let addr = server.addr;
    let ann = register(addr, "ann").await;
    register(addr, "ben").await;
    let daily = server.state.registry.daily().clone();
    for (name, registered) in [("ann", true), ("Ann", false)] {
        daily.submit("2026-12-23".into(), run_of(name, registered, 30)).await;
    }

    assert!(admin(&dir, "rename ann BEN").unwrap_err().contains("taken"));
    assert!(admin(&dir, "rename ann no/way").is_err());
    admin(&dir, "rename ann Anna").unwrap();
    // The login stays valid and shows the new name.
    let (status, body) = session(addr, &ann).await;
    assert!(status == 200 && body.contains(r#""username":"anna""#), "{body}");
    assert_eq!(login(addr, "anna", PW).await.0, 200);
    assert_eq!(login(addr, "ann", PW).await.0, 401);
    let mut names: Vec<_> = daily
        .leaderboard("2026-12-23")
        .entries
        .into_iter()
        .map(|e| (e.player_name, e.registered))
        .collect();
    names.sort();
    assert_eq!(names, [("Ann".to_owned(), false), ("anna".to_owned(), true)]);

    let out = admin(&dir, "reset-password anna").unwrap();
    let password = out.lines().next().unwrap().rsplit(' ').next().unwrap();
    assert_eq!(session(addr, &ann).await.0, 401);
    assert_eq!(login(addr, "anna", PW).await.0, 401);
    assert_eq!(login(addr, "anna", password).await.0, 200);
    server.stop().await;
    let _ = std::fs::remove_dir_all(&dir);
}

fn run_of(name: &str, registered: bool, turns: u32) -> StoredDailyEntry {
    StoredDailyEntry {
        player_name: name.into(),
        registered,
        won: true,
        turns,
        points: 10,
        submitted_at: 1,
    }
}

#[tokio::test]
async fn daily_results_can_be_removed_while_the_server_runs() {
    let dir = temp_dir("admin-daily");
    let server = Server::start(config(dir.clone())).await;
    register(server.addr, "ann").await;
    let daily = server.state.registry.daily().clone();
    let day = "2026-12-23";
    for (name, turns) in [("Rude Name", 20), ("Ben", 25)] {
        daily.submit(day.into(), run_of(name, false, turns)).await;
    }
    let remove = |rest: &str| {
        let mut args: Vec<String> = ["remove-daily", day, "rude name"].map(Into::into).into();
        args.extend(rest.split_whitespace().map(str::to_owned));
        isle_server::admin::run(&args, Some(dir.clone()))
    };
    assert!(remove("").unwrap().contains("Nothing changed"));
    assert_eq!(daily.leaderboard(day).entries.len(), 2);
    assert!(remove("--yes").unwrap().contains("Removed"));
    assert!(remove("--yes").is_err());
    // The running server notices, and does not bring it back when it saves.
    let names = |day: &str| -> Vec<String> {
        let board = daily.leaderboard(day);
        board.entries.into_iter().map(|e| e.player_name).collect()
    };
    assert_eq!(names(day), ["Ben"]);
    daily.submit(day.into(), run_of("Cy", false, 22)).await;
    assert_eq!(names(day), ["Cy", "Ben"]);
    server.stop().await;
    let saved = std::fs::read_to_string(dir.join("daily.json")).unwrap();
    assert!(saved.contains("Cy") && !saved.contains("Rude"), "{saved}");
    let _ = std::fs::remove_dir_all(&dir);
}

/// One ranked game: the accounts in the order they finished.
fn game(store: &AccountStore, id: &str, order: &[i64]) -> usize {
    let entries: Vec<MatchEntry> = (0..4)
        .filter_map(|seat| {
            // Seats do not follow the result.
            let account_id = *order.get((seat as usize + 1) % 4)?;
            let place = 1 + order.iter().position(|&a| a == account_id).unwrap() as u8;
            Some(MatchEntry {
                account_id,
                seat,
                place,
                points: 11 - place,
            })
        })
        .collect();
    store.record_match(id, 4, &entries).unwrap().len()
}

#[tokio::test]
async fn removing_a_game_leaves_ratings_as_if_it_never_happened() {
    let (dir, clean) = (temp_dir("admin-match"), temp_dir("admin-match-clean"));
    let open = |dir: &Path| -> Result<(AccountStore, Vec<i64>), AccountStoreError> {
        let store = AccountStore::open_with(dir, AccountStoreConfig::default())?;
        let ids = ["ann", "ben", "cy", "dee"]
            .into_iter()
            .map(|n| store.register(n, PW).map(|a| a.id))
            .collect::<Result<_, _>>()?;
        Ok((store, ids))
    };
    let ((store, ids), (other, same)) = (open(&dir).unwrap(), open(&clean).unwrap());
    assert_eq!(ids, same);
    let [a, b, c, d] = ids[..] else { unreachable!() };
    for (id, order) in [
        ("GAME2222", vec![a, b, c]),
        ("BAD22222", vec![d, a, b, c]),
        ("GAME3333", vec![b, c]),
        ("GAME4444", vec![c, a, b]),
    ] {
        game(&store, id, &order);
        if id != "BAD22222" {
            game(&other, id, &order);
        }
    }
    let boards = || {
        (
            store.leaderboard(1, 50, 0).unwrap(),
            other.leaderboard(1, 50, 0).unwrap(),
        )
    };
    let (ours, theirs) = boards();
    assert_ne!(ours, theirs);

    let out = admin(&dir, "remove-match bad22222").unwrap();
    assert!(out.contains("dee finished 1") && out.contains("Nothing changed"), "{out}");
    assert_eq!(boards().0, ours);
    admin(&dir, "remove-match bad22222 --yes").unwrap();
    let (ours, theirs) = boards();
    assert_eq!(ours, theirs);
    for name in ["ann", "ben", "cy", "dee"] {
        let [x, y] = [&store, &other].map(|s| s.profile(name, 1, 20).unwrap().unwrap());
        assert_eq!((x.rating, x.games, x.wins, x.rank), (y.rating, y.games, y.wins, y.rank));
        let changes = |p: &isle_proto::ranking::PlayerProfile| -> Vec<_> {
            p.recent.iter().map(|m| (m.before, m.after)).collect()
        };
        assert_eq!(changes(&x), changes(&y));
    }
    // A room that is still open asks for its result again: still removed.
    assert_eq!(game(&store, "BAD22222", &[d, a, b, c]), 0);
    assert_eq!(boards().0, theirs);
    assert!(admin(&dir, "remove-match BAD22222 --yes").is_err());

    // A banned player leaves the leaderboard, and a game they still finish
    // counts for the others only.
    admin(&dir, "ban ben").unwrap();
    let board = store.leaderboard(1, 50, 0).unwrap();
    assert!(board.total == 2 && board.entries.iter().all(|e| e.username != "ben"));
    assert_eq!(store.profile("ben", 1, 20).unwrap().unwrap().rank, None);
    assert_eq!(game(&store, "GAME5555", &[b, a, c]), 2);
    assert_eq!(game(&store, "GAME6666", &[b, a]), 0);
    assert_eq!(store.profile("ben", 1, 20).unwrap().unwrap().games, 3);
    drop((store, other));
    let _ = std::fs::remove_dir_all(&dir);
    let _ = std::fs::remove_dir_all(&clean);
}
