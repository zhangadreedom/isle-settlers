//! Determinization: replaces everything `me` cannot know with a random guess
//! consistent with what `me` can see.
//!
//! Hidden information is: other players' hand composition, other players'
//! development cards, the order of the development deck and the RNG (future
//! dice and steals). What an open trade offer reveals counts as public. The
//! result depends only on public information, `me`'s own cards and the random
//! generator — never on the true hidden values — so a bot that searches
//! determinized states cannot cheat.

use isle_core::{
    Commodity, CommoditySet, DevCard, GameState, MAX_PLAYERS, Resource, ResourceSet, Rng,
    TradeResponse,
};

/// A random full state consistent with `me`'s knowledge of `s`.
pub fn determinize(s: &GameState, me: u8, rng: &mut Rng) -> GameState {
    let mut d = *s;
    let n = s.num_players();
    let me = me as usize;
    let layout = s.board.layout;

    // Resources. The cards held by opponents, taken together, are public:
    // whatever is neither in the bank nor in my hand. Only who holds which
    // card is unknown, so deal that multiset out by the public hand sizes.
    // An open trade offer shows some of them, though: those stay in place.
    let shown = cards_shown_by_offer(s);
    let mut pool: Vec<Resource> = Vec::with_capacity(5 * layout.bank_per_resource() as usize);
    for r in Resource::ALL {
        let elsewhere = layout.bank_per_resource() - s.bank[r] - s.players[me].hand[r];
        let placed: u8 = (0..n).filter(|&q| q != me).map(|q| shown[q][r]).sum();
        pool.extend(std::iter::repeat_n(r, (elsewhere - placed) as usize));
    }
    rng.shuffle(&mut pool);
    let mut cards = pool.into_iter();
    for q in 0..n {
        if q == me {
            continue;
        }
        let mut hand = shown[q];
        for _ in hand.total()..s.players[q].hand.total() {
            hand[cards.next().expect("hand sizes match the pool")] += 1;
        }
        d.players[q].hand = hand;
    }

    // Citadels commodities. Only each seat's total commodity count and the
    // commodity bank are public; deal the unseen pool out by public counts.
    if s.config.scenario.is_citadels() {
        let mut cpool: Vec<Commodity> =
            Vec::with_capacity(3 * layout.bank_per_commodity() as usize);
        for c in Commodity::ALL {
            let elsewhere =
                layout.bank_per_commodity() - s.commodity_bank[c] - s.players[me].commodities[c];
            cpool.extend(std::iter::repeat_n(c, elsewhere as usize));
        }
        rng.shuffle(&mut cpool);
        let mut ccards = cpool.into_iter();
        for q in 0..n {
            if q == me {
                continue;
            }
            let count = s.players[q].commodities.total();
            let mut comm = CommoditySet::EMPTY;
            for _ in 0..count {
                comm[ccards.next().expect("commodity sizes match the pool")] += 1;
            }
            d.players[q].commodities = comm;
        }
    }

    // Development cards. Unseen = the full deck minus my cards and every card
    // played face up. Opponents keep their public card counts; the deck keeps
    // its length. (Cards an opponent bought this turn are treated as
    // playable: which of their cards are new is not tracked publicly.)
    let mut unseen: Vec<DevCard> = Vec::with_capacity(layout.dev_deck_size());
    for card in DevCard::ALL {
        let c = card.index();
        let mine = s.players[me].dev_cards[c] + s.players[me].new_dev_cards[c];
        let played: u8 = (0..n).map(|q| s.players[q].played_dev_cards[c]).sum();
        let left = card.count_in_deck(layout) - mine - played;
        unseen.extend(std::iter::repeat_n(card, left as usize));
    }
    rng.shuffle(&mut unseen);
    let mut unseen = unseen.into_iter();
    for q in 0..n {
        if q == me {
            continue;
        }
        let count = s.players[q].dev_card_count();
        let mut held = [0u8; 5];
        for _ in 0..count {
            held[unseen.next().expect("dev card counts match").index()] += 1;
        }
        d.players[q].dev_cards = held;
        d.players[q].new_dev_cards = [0; 5];
    }
    let deck: Vec<DevCard> = unseen.collect();
    debug_assert_eq!(deck.len(), s.dev_deck_len as usize);
    d.dev_deck[..deck.len()].copy_from_slice(&deck);

    // Unexplored fog stacks. The multiset of remaining tiles and number
    // tokens is public (initial pool minus revealed tiles); only their order
    // is hidden, so sort into canonical order first and shuffle.
    if layout.has_fog() && s.fog_terrain_len > 0 {
        let tlen = s.fog_terrain_len as usize;
        d.fog_terrain[..tlen].sort_unstable_by_key(|&t| t as u8);
        rng.shuffle(&mut d.fog_terrain[..tlen]);
        let nlen = s.fog_numbers_len as usize;
        d.fog_numbers[..nlen].sort_unstable();
        rng.shuffle(&mut d.fog_numbers[..nlen]);
    }

    // Balanced 36-card dice deck: only `dice_deck_len` is public in `PlayerView`,
    // so refill with a fresh shuffled permutation while keeping `dice_deck_len`.
    if s.config.event_deck {
        d.dice_deck = isle_core::CANONICAL_DICE_DECK;
        rng.shuffle(&mut d.dice_deck);
        d.dice_deck_len = s.dice_deck_len;
    }

    // Future dice and steals.
    d.rng = Rng::new(rng.next_u64());
    d
}

/// Cards each player is publicly known to hold because of the open trade
/// offer: only someone who has the cards may make or accept it, and no hand
/// changes while it stands.
fn cards_shown_by_offer(s: &GameState) -> [ResourceSet; MAX_PLAYERS] {
    let mut shown = [ResourceSet::EMPTY; MAX_PLAYERS];
    if let Some(offer) = s.trade {
        for q in 0..s.num_players() {
            if offer.responses[q] == TradeResponse::Accepted {
                shown[q] = offer.get;
            }
        }
        shown[s.current as usize] = offer.give;
    }
    shown
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::{Bot, WeightedRandomBot};
    use isle_core::{Action, GameConfig};

    pub(crate) fn sample_states() -> Vec<GameState> {
        let mut out = Vec::new();
        for (scenario, players, event_deck, seeds) in [
            (isle_core::Scenario::Classic, 4u8, false, 0..14u64),
            (isle_core::Scenario::FogIslands, 4u8, false, 14..22u64),
            (isle_core::Scenario::FogIslands, 6u8, false, 22..28u64),
            (isle_core::Scenario::Citadels, 4u8, false, 28..38u64),
            (isle_core::Scenario::Fishermen, 4u8, true, 38..46u64),
            (isle_core::Scenario::Caravans, 4u8, false, 46..56u64),
            (isle_core::Scenario::Explorers, 4u8, false, 56..64u64),
            (isle_core::Scenario::FourIslands, 4u8, false, 64..72u64),
        ] {
            for seed in seeds {
                let config = GameConfig {
                    event_deck,
                    ..GameConfig::scenario(scenario, players)
                };
                let mut g = GameState::new(config, seed).unwrap();
                let mut bots: Vec<WeightedRandomBot> = (0..players as u64)
                    .map(|k| WeightedRandomBot::new(seed * 9 + k))
                    .collect();
                let mut legal = Vec::new();
                for step in 0..500 {
                    let Some(p) = g.to_move() else { break };
                    g.legal_actions(p, &mut legal);
                    let a = bots[p as usize].choose(&g, p, &legal);
                    g.apply(p, a).unwrap();
                    if step % 60 == 59 {
                        out.push(g);
                    }
                }
            }
        }
        out
    }

    /// Changes only what player `me` cannot observe.
    fn scramble(g: &GameState, me: u8, seed: u64) -> GameState {
        let mut rng = Rng::new(seed);
        let mut h = determinize(g, me, &mut rng);
        h.rng = Rng::new(seed ^ 77);
        h
    }

    #[test]
    fn keeps_public_and_own_information_and_conservation() {
        let states = sample_states();
        let saw_citadel_comm = states.iter().any(|g| {
            g.config.scenario.is_citadels()
                && (0..g.num_players()).any(|q| g.players[q].commodities.total() > 0)
        });
        assert!(saw_citadel_comm, "expected Citadels states with commodities");
        for g in states {
            let n = g.num_players();
            for me in 0..n as u8 {
                let d = determinize(&g, me, &mut Rng::new(5));
                d.check_invariants().unwrap();
                assert_eq!(d.players[me as usize].hand, g.players[me as usize].hand);
                assert_eq!(
                    d.players[me as usize].commodities,
                    g.players[me as usize].commodities
                );
                assert_eq!(
                    d.players[me as usize].dev_cards,
                    g.players[me as usize].dev_cards
                );
                for q in 0..n {
                    assert_eq!(d.players[q].hand.total(), g.players[q].hand.total());
                    assert_eq!(
                        d.players[q].commodities.total(),
                        g.players[q].commodities.total()
                    );
                    assert_eq!(d.players[q].dev_card_count(), g.players[q].dev_card_count());
                    assert_eq!(d.players[q].played_dev_cards, g.players[q].played_dev_cards);
                }
                assert_eq!(d.dev_deck_len, g.dev_deck_len);
                assert_eq!(
                    (
                        d.bank,
                        d.commodity_bank,
                        d.settlements,
                        d.cities,
                        d.roads,
                        d.ships,
                        d.phase,
                    ),
                    (
                        g.bank,
                        g.commodity_bank,
                        g.settlements,
                        g.cities,
                        g.roads,
                        g.ships,
                        g.phase,
                    )
                );
            }
        }
    }

    /// Every sampled state with an offer on the table that some players have
    /// accepted.
    fn states_with_accepted_offers() -> Vec<GameState> {
        let mut out = Vec::new();
        for mut g in sample_states() {
            let me = g.current;
            if g.phase != isle_core::Phase::Main || g.trade.is_some() {
                continue;
            }
            let hand = g.players[me as usize].hand;
            let offer = Resource::ALL.into_iter().find_map(|give| {
                let get = Resource::ALL.into_iter().find(|&get| {
                    get != give
                        && (0..g.num_players())
                            .any(|q| q != me as usize && g.players[q].hand[get] > 0)
                })?;
                (hand[give] > 0).then_some((give, get))
            });
            let Some((give, get)) = offer else { continue };
            g.apply(
                me,
                Action::ProposeTrade {
                    give: ResourceSet::single(give, 1),
                    get: ResourceSet::single(get, 1),
                },
            )
            .unwrap();
            for q in 0..g.num_players() as u8 {
                if q != me {
                    let accept = g.players[q as usize].hand[get] > 0;
                    g.apply(q, Action::RespondTrade { accept }).unwrap();
                }
            }
            out.push(g);
        }
        assert!(out.len() > 50, "only {} states with offers", out.len());
        out
    }

    /// Who accepted an offer holds the cards asked for, and who made it holds
    /// the cards offered: both are public, so no guess may contradict them.
    #[test]
    fn open_offers_stay_possible() {
        for g in states_with_accepted_offers() {
            let current = g.current;
            let mut legal = Vec::new();
            g.legal_actions(current, &mut legal);
            for me in 0..g.num_players() as u8 {
                for seed in 0..8 {
                    let d = determinize(&g, me, &mut Rng::new(seed));
                    d.check_invariants().unwrap();
                    for &a in &legal {
                        if matches!(a, Action::ConfirmTrade { .. }) {
                            assert_eq!(d.check(current, a), Ok(()), "{a:?} seen by {me}");
                        }
                    }
                    for q in 0..g.num_players() {
                        assert_eq!(d.players[q].hand.total(), g.players[q].hand.total());
                    }
                }
            }
        }
    }

    #[test]
    fn result_does_not_depend_on_hidden_information() {
        let states = [sample_states(), states_with_accepted_offers()].concat();
        for (i, g) in states.iter().enumerate() {
            for me in 0..g.num_players() as u8 {
                // Two states that look the same to `me`...
                let other = scramble(g, me, i as u64 * 31 + me as u64);
                // ...determinize to exactly the same state with the same RNG.
                let a = determinize(g, me, &mut Rng::new(99));
                let b = determinize(&other, me, &mut Rng::new(99));
                assert_eq!(a, b);
            }
        }
    }
}
