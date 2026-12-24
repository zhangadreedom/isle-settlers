//! What one player or one address may ask of the server.

mod common;

use std::net::SocketAddr;
use std::time::Duration;

use common::*;
use futures_util::{SinkExt, StreamExt};
use isle_core::{Action, Phase, Resource, ResourceSet, TradeResponse};
use isle_proto::net::{BotLevel, ClientMsg};
use isle_server::{AppState, ServerConfig};
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;

/// Two people at a two-seat table, on the first player's first turn with an
/// offer the second one can accept.
async fn table_with_an_offer(addr: SocketAddr) -> (Client, Client) {
    loop {
        let mut ann = Client::create(addr, 2, "Ann").await;
        let mut ben = Client::join(addr, &ann.room_id, "Ben", None).await;
        ann.send(&ClientMsg::Start).await;
        ann.until(|c| c.view.is_some()).await;
        ben.until(|c| c.view.is_some()).await;
        // Play on until Ann can offer a card for one that Ben holds.
        for _ in 0..400 {
            let view = ann.view.clone().unwrap();
            if view.winner.is_some() {
                break;
            }
            let mine = view.me.as_ref().unwrap().hand;
            let his = ben.view.as_ref().unwrap().me.as_ref().unwrap().hand;
            let give = Resource::ALL.into_iter().find(|&r| mine[r] > 0);
            let get = Resource::ALL
                .into_iter()
                .find(|&r| his[r] > 0 && Some(r) != give);
            if view.phase == Phase::Main
                && view.current == 0
                && let (Some(give), Some(get)) = (give, get)
            {
                let offer = Action::ProposeTrade {
                    give: ResourceSet::single(give, 1),
                    get: ResourceSet::single(get, 1),
                };
                act(&mut ann, offer).await;
                for c in [&mut ann, &mut ben] {
                    c.until(|c| c.view.as_ref().unwrap().trade.is_some()).await;
                }
                return (ann, ben);
            }
            let version = ann.legal.as_ref().unwrap().version;
            let ann_moves = choose(&ann.legal.as_ref().unwrap().actions);
            let (mover, action) = match ann_moves {
                Some(a) => (&mut ann, a),
                None => {
                    let a = choose(&ben.legal.as_ref().unwrap().actions).expect("somebody moves");
                    (&mut ben, a)
                }
            };
            act(mover, action).await;
            for c in [&mut ann, &mut ben] {
                c.until(|c| c.legal.as_ref().unwrap().version > version).await;
            }
        }
    }
}

async fn act(c: &mut Client, action: Action) {
    let version = c.legal.as_ref().map_or(0, |l| l.version);
    c.send(&ClientMsg::Act { version, action }).await;
}

fn answers(c: &Client) -> Vec<bool> {
    let legal = &c.legal.as_ref().unwrap().actions;
    legal
        .iter()
        .filter_map(|a| match a {
            Action::RespondTrade { accept } => Some(*accept),
            _ => None,
        })
        .collect()
}

fn answer(c: &Client) -> TradeResponse {
    c.view.as_ref().unwrap().trade.unwrap().responses[1]
}

/// Accepting can be taken back once; declining is final.
#[tokio::test]
async fn an_offer_is_answered_once() {
    let server = Server::start(fast_config()).await;
    let (ann, mut ben) = table_with_an_offer(server.addr).await;
    assert_eq!(answers(&ben), [true, false]);

    act(&mut ben, Action::RespondTrade { accept: true }).await;
    ben.until(|c| answer(c) == TradeResponse::Accepted).await;
    assert_eq!(answers(&ben), [false]);
    let version = ben.legal.as_ref().unwrap().version;
    act(&mut ben, Action::RespondTrade { accept: true }).await;
    ben.until(|c| !c.errors.is_empty()).await;
    assert_eq!(ben.errors, ["AlreadyAnswered"]);

    act(&mut ben, Action::RespondTrade { accept: false }).await;
    ben.until(|c| answer(c) == TradeResponse::Rejected).await;
    assert!(answers(&ben).is_empty());
    for accept in [false, true] {
        ben.errors.clear();
        act(&mut ben, Action::RespondTrade { accept }).await;
        ben.until(|c| !c.errors.is_empty()).await;
        assert_eq!(ben.errors, ["AlreadyAnswered"]);
    }
    // Only the two answers that counted are in the game's record.
    assert_eq!(ben.legal.as_ref().unwrap().version, version + 1);
    drop((ann, ben));
    server.stop().await;
}

/// A new offer may be answered again.
#[tokio::test]
async fn the_next_offer_is_a_new_question() {
    let server = Server::start(fast_config()).await;
    let (mut ann, mut ben) = table_with_an_offer(server.addr).await;
    act(&mut ben, Action::RespondTrade { accept: false }).await;
    ann.until(|c| answer(c) == TradeResponse::Rejected).await;
    ben.until(|c| answer(c) == TradeResponse::Rejected).await;
    let offer = ann.view.as_ref().unwrap().trade.unwrap();
    act(&mut ann, Action::CancelTrade).await;
    ann.until(|c| c.view.as_ref().unwrap().trade.is_none()).await;
    let again = Action::ProposeTrade {
        give: offer.give,
        get: offer.get,
    };
    act(&mut ann, again).await;
    ben.until(|c| {
        let trade = c.view.as_ref().unwrap().trade;
        trade.is_some_and(|t| t.responses[1] == TradeResponse::Pending)
    })
    .await;
    act(&mut ben, Action::RespondTrade { accept: true }).await;
    ben.until(|c| answer(c) == TradeResponse::Accepted).await;
    assert!(ben.errors.is_empty(), "{:?}", ben.errors);
    server.stop().await;
}

/// A seat that sends without pause is held back, over all its connections;
/// chat and the other seats are not affected.
#[tokio::test]
async fn a_seat_cannot_flood_its_room() {
    let config = ServerConfig {
        action_rate: rate(5, 60),
        ..fast_config()
    };
    let server = Server::start(config).await;
    let mut ann = Client::create(server.addr, 3, "Ann").await;
    let mut ben = Client::join(server.addr, &ann.room_id, "Ben", None).await;
    let mut ann2 = Client::join(server.addr, &ann.room_id, "Ann", ann.token.clone()).await;
    for ranked in [true, false, true, false] {
        ann.send(&ClientMsg::SetRanked { ranked }).await;
    }
    ann2.send(&ClientMsg::SetRanked { ranked: true }).await;
    ann2.until(|c| c.room.as_ref().unwrap().ranked).await;
    ann.send(&ClientMsg::SetRanked { ranked: false }).await;
    ann.until(|c| !c.errors.is_empty()).await;
    ann2.send(&ClientMsg::SetRanked { ranked: false }).await;
    ann2.until(|c| !c.errors.is_empty()).await;
    assert_eq!((&ann.errors[0][..], &ann2.errors[0][..]), ("TooFast", "TooFast"));
    ann.send(&ClientMsg::Chat { text: "hi".into() }).await;
    ann.until(|c| !c.chats.is_empty()).await;
    ben.send(&ClientMsg::SetRanked { ranked: false }).await;
    ben.until(|c| !c.errors.is_empty()).await;
    assert_eq!(ben.errors, ["NotHost"]);
    server.stop().await;
}

/// Sends `Create` as a client the proxy reports at `ip`; returns the error.
async fn create_from(addr: SocketAddr, ip: &str) -> Option<String> {
    let mut request = format!("ws://{addr}/api/ws").into_client_request().unwrap();
    request
        .headers_mut()
        .insert("X-Forwarded-For", ip.parse().unwrap());
    let (mut ws, _) = tokio_tungstenite::connect_async(request).await.unwrap();
    let create = ClientMsg::Create {
        players: 4,
        bots: BotLevel::Normal,
        name: "Ann".into(),
        ranked: false,
        scenario: Default::default(),
        rules: Default::default(),
        session: None,
        is_public: false,
    };
    let text = serde_json::to_string(&create).unwrap();
    ws.send(Message::Text(text.into())).await.unwrap();
    let Message::Text(reply) = ws.next().await.unwrap().unwrap() else {
        panic!("not text")
    };
    let reply: serde_json::Value = serde_json::from_str(&reply).unwrap();
    (reply["type"] == "Error").then(|| reply["value"]["code"].as_str().unwrap().to_owned())
}

#[tokio::test]
async fn new_rooms_are_limited_per_address() {
    let config = ServerConfig {
        room_rate: rate(3, 60),
        client_ip_header: Some("X-Forwarded-For".into()),
        ..fast_config()
    };
    let server = Server::start(config).await;
    let addr = server.addr;
    for _ in 0..3 {
        // The proxy appends the address it saw; the rest may be made up.
        assert_eq!(create_from(addr, "10.0.0.1, 198.51.100.7").await, None);
    }
    let refused = Some("TooManyNewRooms".to_owned());
    assert_eq!(create_from(addr, "198.51.100.7").await, refused);
    assert_eq!(create_from(addr, "198.51.100.8").await, None);
    assert_eq!(server.state.registry.room_count(), 4);

    // Quick match draws from the same budget, but only when it needs a new
    // room; it is no way around the limit.
    let quick = |ip: &'static str, scenario: &'static str| async move {
        let body = format!(r#"{{"scenario":"{scenario}","players":4,"ranked":false}}"#);
        let headers = [("X-Forwarded-For", ip)];
        let (status, _, body) =
            http(addr, "POST", "/api/matchmake", &headers, Some(&body)).await;
        (status, body)
    };
    let (status, body) = quick("198.51.100.7", "Classic").await;
    assert_eq!((status, body.contains("TooManyNewRooms")), (429, true), "{body}");
    let (status, body) = quick("198.51.100.8", "Classic").await;
    assert_eq!((status, body.contains(r#""created":true"#)), (200, true), "{body}");
    let (status, body) = quick("198.51.100.7", "Classic").await;
    assert_eq!((status, body.contains(r#""created":false"#)), (200, true), "{body}");
    server.stop().await;
}

#[tokio::test]
async fn the_number_of_open_rooms_is_capped() {
    let config = ServerConfig {
        max_rooms: 2,
        ..fast_config()
    };
    let server = Server::start(config).await;
    let a = Client::create(server.addr, 3, "Ann").await;
    let b = Client::create(server.addr, 3, "Ben").await;
    let c = Client::create(server.addr, 3, "Cy").await;
    assert!(a.errors.is_empty() && b.errors.is_empty());
    assert_eq!(c.errors, ["TooManyRooms"]);
    server.stop().await;
}

/// Games saved before answers were limited still load, with every answer.
#[tokio::test]
async fn old_games_with_repeated_answers_still_load() {
    let dir = temp_dir("limits-restore");
    let config = ServerConfig {
        data_dir: Some(dir.clone()),
        accounts: false,
        ..fast_config()
    };
    let server = Server::start(config.clone()).await;
    let (ann, ben) = table_with_an_offer(server.addr).await;
    let (room, token) = (ben.room_id.clone(), ben.token.clone());
    let version = ben.legal.as_ref().unwrap().version;
    drop((ann, ben));
    server.stop().await;

    // As v1.3.0 would have saved it: thirty answers to one offer.
    let file = dir.join(format!("{room}.json"));
    let mut saved: serde_json::Value =
        serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
    let actions = saved["actions"].as_array_mut().unwrap();
    assert_eq!(actions.len(), version as usize);
    for i in 0..30 {
        let action = Action::RespondTrade { accept: i % 3 == 0 };
        actions.push(serde_json::to_value((1u8, action)).unwrap());
    }
    std::fs::write(&file, serde_json::to_vec(&saved).unwrap()).unwrap();

    let state = AppState::new(config.clone()).unwrap();
    assert_eq!(state.registry.room_count(), 1);
    state.registry.shutdown().await;
    let server = Server::start(config).await;
    let mut ben = Client::join(server.addr, &room, "Ben", token).await;
    ben.until(|c| c.view.is_some()).await;
    assert_eq!(ben.legal.as_ref().unwrap().version, version + 30);
    assert_eq!(answer(&ben), TradeResponse::Rejected);
    server.stop().await;
    tokio::time::sleep(Duration::from_millis(50)).await;
    let _ = std::fs::remove_dir_all(&dir);
}
