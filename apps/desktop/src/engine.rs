use std::collections::{HashMap, HashSet};

use crate::{
    provenance::{ScanCandidate, ScanEvidence, SourceId},
    GameItem, GameMetadata, ManualGameRecord, SourceMetadataObservation, SpinHistoryItem,
    WeightedPoolGame,
};

#[derive(Clone, Debug)]
pub(crate) struct SuggestedWeights {
    pub(crate) steamcharts: f64,
    pub(crate) steamdb: f64,
    pub(crate) twitch: f64,
    pub(crate) steam_import: f64,
    pub(crate) manual: f64,
    pub(crate) scanned: f64,
}

#[derive(Clone, Debug)]
pub(crate) struct DerivedWheelData {
    pub(crate) spin_pool: Vec<WeightedPoolGame>,
    pub(crate) cooldown_exhausted: bool,
    pub(crate) wheel_background: String,
    pub(crate) wheel_labels: Vec<(f64, f64, String)>,
    pub(crate) behavior_signal_count: usize,
    pub(crate) suggested_weights: SuggestedWeights,
    pub(crate) adaptive_spin_weights: Vec<f64>,
    pub(crate) base_count: usize,
    pub(crate) status_excluded_count: usize,
    pub(crate) cooldown_excluded_count: usize,
}

#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum SelectionMode {
    Equal,
    Weighted,
    Adaptive,
}

impl SelectionMode {
    pub(crate) fn from_toggles(weighted: bool, adaptive: bool) -> Self {
        if !weighted {
            Self::Equal
        } else if adaptive {
            Self::Adaptive
        } else {
            Self::Weighted
        }
    }
}

#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DecisionCandidate {
    id: String,
    sources: Vec<SourceId>,
    weight: f64,
    odds: f64,
}

#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DecisionTrace {
    version: u8,
    mode: SelectionMode,
    candidates: Vec<DecisionCandidate>,
    winner_id: String,
}

#[derive(Clone, Debug)]
pub(crate) struct SpinOperation {
    pub(crate) id: u64,
    pub(crate) eligible: Vec<WeightedPoolGame>,
    pub(crate) effective_weights: Vec<f64>,
    pub(crate) winner_index: usize,
    pub(crate) winner: SpinHistoryItem,
    pub(crate) decision_trace: Option<DecisionTrace>,
    pub(crate) wheel_labels: Vec<(f64, f64, String)>,
    pub(crate) wheel_background: String,
    pub(crate) transition: String,
}

impl SpinOperation {
    pub(crate) fn new(
        id: u64,
        eligible: &[WeightedPoolGame],
        effective_weights: &[f64],
        winner_index: usize,
        wheel_labels: &[(f64, f64, String)],
        wheel_background: &str,
        transition: &str,
    ) -> Self {
        assert!(!eligible.is_empty() && winner_index < eligible.len());
        assert_eq!(eligible.len(), effective_weights.len());
        let selected = &eligible[winner_index];
        let total = effective_weights.iter().sum::<f64>();
        Self {
            id,
            eligible: eligible.to_vec(),
            effective_weights: effective_weights.to_vec(),
            winner_index,
            winner: SpinHistoryItem {
                choice_method: None,
                spun_at: Some(crate::current_timestamp()),
                url: selected
                    .id
                    .strip_prefix("steam:")
                    .and_then(|value| value.parse::<u64>().ok())
                    .filter(|id| *id > 0)
                    .map(|id| format!("https://store.steampowered.com/app/{id}/"))
                    .or_else(|| {
                        selected
                            .metadata_observations
                            .iter()
                            .filter_map(|item| item.metadata.url.as_deref())
                            .find_map(crate::safe_game_page)
                    }),
                id: Some(selected.id.clone()),
                name: selected.name.clone(),
                display_name: selected.display_name.clone(),
                sources: selected.sources.join(" + "),
                source_ids: selected.source_ids.clone(),
                odds: effective_weights[winner_index] / total,
            },
            decision_trace: None,
            wheel_labels: wheel_labels.to_vec(),
            wheel_background: wheel_background.to_string(),
            transition: transition.to_string(),
        }
    }
    pub(crate) fn with_mode(mut self, mode: SelectionMode) -> Self {
        let total = self.effective_weights.iter().sum::<f64>();
        self.decision_trace = Some(DecisionTrace {
            version: 1,
            mode,
            candidates: self
                .eligible
                .iter()
                .zip(&self.effective_weights)
                .map(|(game, weight)| DecisionCandidate {
                    id: game.id.clone(),
                    sources: game.source_ids.clone(),
                    weight: *weight,
                    odds: weight / total,
                })
                .collect(),
            winner_id: self.eligible[self.winner_index].id.clone(),
        });
        self
    }
}

pub(crate) fn take_spin_result(
    pending: &mut Option<SpinOperation>,
    expected_id: u64,
) -> Option<SpinOperation> {
    if pending
        .as_ref()
        .is_some_and(|operation| operation.id == expected_id)
    {
        pending.take()
    } else {
        None
    }
}

pub(crate) fn build_weighted_pool(
    include_steamcharts: bool,
    include_steamdb: bool,
    include_twitch: bool,
    include_steam_import: bool,
    include_manual: bool,
    include_scanned: bool,
    weighted_mode: bool,
    steamcharts_weight: f64,
    steamdb_weight: f64,
    twitch_weight: f64,
    steam_import_weight: f64,
    manual_weight: f64,
    scanned_weight: f64,
    steamcharts: &[GameItem],
    steamdb: &[GameItem],
    twitch: &[GameItem],
    steam_import: &[GameItem],
    manual: &[ManualGameRecord],
    scanned: &[ScanCandidate],
) -> Vec<WeightedPoolGame> {
    build_weighted_pool_with_itchio(
        include_steamcharts,
        include_steamdb,
        include_twitch,
        include_steam_import,
        include_manual,
        include_scanned,
        weighted_mode,
        steamcharts_weight,
        steamdb_weight,
        twitch_weight,
        steam_import_weight,
        manual_weight,
        scanned_weight,
        steamcharts,
        steamdb,
        twitch,
        steam_import,
        manual,
        scanned,
        false,
        1.0,
        &[],
    )
}

pub(crate) fn build_weighted_pool_with_itchio(
    include_steamcharts: bool,
    include_steamdb: bool,
    include_twitch: bool,
    include_steam_import: bool,
    include_manual: bool,
    include_scanned: bool,
    weighted_mode: bool,
    steamcharts_weight: f64,
    steamdb_weight: f64,
    twitch_weight: f64,
    steam_import_weight: f64,
    manual_weight: f64,
    scanned_weight: f64,
    steamcharts: &[GameItem],
    steamdb: &[GameItem],
    twitch: &[GameItem],
    steam_import: &[GameItem],
    manual: &[ManualGameRecord],
    scanned: &[ScanCandidate],
    include_itchio: bool,
    itchio_weight: f64,
    itchio: &[GameItem],
) -> Vec<WeightedPoolGame> {
    build_weighted_pool_with_links(
        include_steamcharts,
        include_steamdb,
        include_twitch,
        include_steam_import,
        include_manual,
        include_scanned,
        weighted_mode,
        steamcharts_weight,
        steamdb_weight,
        twitch_weight,
        steam_import_weight,
        manual_weight,
        scanned_weight,
        steamcharts,
        steamdb,
        twitch,
        steam_import,
        manual,
        scanned,
        include_itchio,
        itchio_weight,
        itchio,
        &std::collections::BTreeMap::new(),
    )
}

pub(crate) fn build_weighted_pool_with_links(
    include_steamcharts: bool,
    include_steamdb: bool,
    include_twitch: bool,
    include_steam_import: bool,
    include_manual: bool,
    include_scanned: bool,
    weighted_mode: bool,
    steamcharts_weight: f64,
    steamdb_weight: f64,
    twitch_weight: f64,
    steam_import_weight: f64,
    manual_weight: f64,
    scanned_weight: f64,
    steamcharts: &[GameItem],
    steamdb: &[GameItem],
    twitch: &[GameItem],
    steam_import: &[GameItem],
    manual: &[ManualGameRecord],
    scanned: &[ScanCandidate],
    include_itchio: bool,
    itchio_weight: f64,
    itchio: &[GameItem],
    links: &std::collections::BTreeMap<String, crate::categories::GameAttributes>,
) -> Vec<WeightedPoolGame> {
    let mut pool = HashMap::<String, WeightedPoolGame>::new();
    let mut contributions = HashMap::<(String, SourceId), f64>::new();

    let mut insert = |name: &str,
                      source: SourceId,
                      id: Option<String>,
                      base_weight: f64,
                      rank: Option<usize>,
                      _score: Option<u64>,
                      scan_evidence: &[ScanEvidence],
                      metadata: Option<&GameMetadata>| {
        let trimmed = name.trim().to_string();
        if trimmed.is_empty() {
            return;
        }
        let label = source.display_label();
        let raw_key =
            id.unwrap_or_else(|| format!("source:{}:{}", source.as_str(), trimmed.to_lowercase()));
        let key = crate::identity::canonical_identity(&raw_key, links);
        let score_weight = compute_weight(base_weight, rank);
        let contribution = contributions.entry((key.clone(), source)).or_insert(0.0);
        *contribution = contribution.max(score_weight);
        if let Some(existing) = pool.get_mut(&key) {
            if !existing.source_ids.contains(&source) {
                existing.sources.push(label.to_string());
                existing.source_ids.push(source);
            }
            for evidence in scan_evidence {
                if !existing.scan_evidence.contains(evidence) {
                    existing.scan_evidence.push(*evidence);
                }
            }
            if let Some(metadata) = metadata {
                existing
                    .metadata_observations
                    .push(SourceMetadataObservation {
                        source,
                        metadata: metadata.clone(),
                    });
            }
        } else {
            pool.insert(
                key.clone(),
                WeightedPoolGame {
                    id: key,
                    display_name: trimmed.clone(),
                    name: trimmed,
                    sources: vec![label.to_string()],
                    source_ids: vec![source],
                    scan_evidence: scan_evidence.to_vec(),
                    metadata_observations: metadata
                        .map(|metadata| {
                            vec![SourceMetadataObservation {
                                source,
                                metadata: metadata.clone(),
                            }]
                        })
                        .unwrap_or_default(),
                    weight: score_weight,
                },
            );
        }
    };

    if include_steamcharts {
        for game in steamcharts {
            insert(
                &game.name,
                SourceId::Steamcharts,
                game.app_id
                    .filter(|id| *id > 0)
                    .map(|id| format!("steam:{id}")),
                steamcharts_weight,
                game.rank,
                game.score,
                &[],
                Some(&game.metadata),
            );
        }
    }
    if include_steamdb {
        for game in steamdb {
            insert(
                &game.name,
                SourceId::Steamdb,
                game.app_id
                    .filter(|id| *id > 0)
                    .map(|id| format!("steam:{id}")),
                steamdb_weight,
                game.rank,
                game.score,
                &[],
                Some(&game.metadata),
            );
        }
    }
    if include_twitch {
        for game in twitch {
            insert(
                &game.name,
                SourceId::Twitchmetrics,
                game.app_id
                    .filter(|id| *id > 0)
                    .map(|id| format!("steam:{id}")),
                twitch_weight,
                game.rank,
                game.score,
                &[],
                Some(&game.metadata),
            );
        }
    }
    if include_itchio {
        for game in itchio {
            insert(
                &game.name,
                SourceId::Itchio,
                game.app_id
                    .filter(|id| *id > 0)
                    .map(|id| format!("steam:{id}")),
                itchio_weight,
                game.rank,
                game.score,
                &[],
                Some(&game.metadata),
            );
        }
    }
    if include_steam_import {
        for game in steam_import {
            insert(
                &game.name,
                SourceId::SteamImport,
                game.app_id
                    .filter(|id| *id > 0)
                    .map(|id| format!("steam:{id}")),
                steam_import_weight,
                game.rank,
                game.score,
                &[],
                Some(&game.metadata),
            );
        }
    }
    if include_manual {
        for game in manual {
            insert(
                &game.name,
                SourceId::Manual,
                Some(game.id.clone()),
                manual_weight,
                None,
                None,
                &[],
                None,
            );
        }
    }
    if include_scanned {
        for game in scanned {
            insert(
                &game.name,
                SourceId::Scan,
                game.stable_id.clone(),
                scanned_weight,
                None,
                None,
                &game.evidence,
                None,
            );
        }
    }

    let mut output = pool.into_values().collect::<Vec<_>>();
    output.sort_by(|left, right| left.id.cmp(&right.id));
    for game in &mut output {
        game.weight = if weighted_mode {
            game.source_ids
                .iter()
                .map(|source| contributions[&(game.id.clone(), *source)])
                .sum()
        } else {
            1.0
        };
    }
    let mut title_counts = HashMap::new();
    for game in &output {
        *title_counts
            .entry(game.name.to_lowercase())
            .or_insert(0_usize) += 1;
    }
    let mut title_ordinals = HashMap::new();
    for game in &mut output {
        let key = game.name.to_lowercase();
        if title_counts[&key] > 1 {
            let ordinal = title_ordinals.entry(key).or_insert(0_usize);
            *ordinal += 1;
            game.display_name = format!("{} ({})", game.name, ordinal);
        }
    }
    output
}

pub(crate) fn exclude_statused_games(
    pool: &[WeightedPoolGame],
    played_ids: &[String],
    completed_ids: &[String],
) -> Vec<WeightedPoolGame> {
    let excluded = played_ids
        .iter()
        .chain(completed_ids)
        .map(String::as_str)
        .collect::<HashSet<_>>();
    pool.iter()
        .filter(|entry| !excluded.contains(entry.id.as_str()))
        .cloned()
        .collect()
}

pub(crate) fn derive_wheel_data(
    full_pool: &[WeightedPoolGame],
    spin_history: &[SpinHistoryItem],
    cooldown_spins: usize,
    adaptive_recommendations: bool,
) -> DerivedWheelData {
    derive_selection_data(
        full_pool,
        spin_history,
        cooldown_spins,
        true,
        adaptive_recommendations,
        &[],
        &[],
    )
}

pub(crate) fn derive_selection_data(
    full_pool: &[WeightedPoolGame],
    spin_history: &[SpinHistoryItem],
    cooldown_spins: usize,
    weighted_mode: bool,
    adaptive_recommendations: bool,
    played_ids: &[String],
    completed_ids: &[String],
) -> DerivedWheelData {
    derive_selection_data_with_learning(
        full_pool,
        spin_history,
        cooldown_spins,
        weighted_mode,
        adaptive_recommendations,
        played_ids,
        completed_ids,
        full_pool,
        played_ids,
        completed_ids,
    )
}

pub(crate) fn derive_selection_data_with_learning(
    full_pool: &[WeightedPoolGame],
    spin_history: &[SpinHistoryItem],
    cooldown_spins: usize,
    weighted_mode: bool,
    adaptive_recommendations: bool,
    played_ids: &[String],
    completed_ids: &[String],
    learning_pool: &[WeightedPoolGame],
    learning_played: &[String],
    learning_completed: &[String],
) -> DerivedWheelData {
    let status_pool = exclude_statused_games(full_pool, played_ids, completed_ids);
    let blocked_ids = spin_history
        .iter()
        .take(cooldown_spins)
        .filter_map(|entry| entry.id.as_ref())
        .collect::<HashSet<_>>();
    let blocked_legacy_names = spin_history
        .iter()
        .take(cooldown_spins)
        .filter(|entry| entry.id.is_none())
        .map(|entry| entry.name.trim().to_lowercase())
        .collect::<HashSet<_>>();
    let spin_pool = status_pool
        .iter()
        .filter(|entry| {
            !blocked_ids.contains(&entry.id)
                && !blocked_legacy_names.contains(&entry.name.to_lowercase())
        })
        .cloned()
        .collect::<Vec<_>>();
    let cooldown_exhausted = !status_pool.is_empty() && spin_pool.is_empty();
    let segment_angle = 360.0 / spin_pool.len().max(1) as f64;
    let wheel_background = if spin_pool.is_empty() {
        "var(--paper)".to_string()
    } else {
        wheel_gradient(spin_pool.len())
    };
    let wheel_labels = if spin_pool.len() > 50 {
        Vec::new()
    } else {
        spin_pool
            .iter()
            .enumerate()
            .map(|(index, pool_game)| {
                let angle = index as f64 * segment_angle + segment_angle / 2.0;
                let flip = if angle > 90.0 && angle < 270.0 {
                    180.0
                } else {
                    0.0
                };
                let label = if spin_pool.len() <= 12 {
                    pool_game.display_name.clone()
                } else {
                    (index + 1).to_string()
                };
                (angle, flip, label)
            })
            .collect::<Vec<_>>()
    };

    let (behavior_multipliers, behavior_signal_count) =
        compute_behavior_multipliers(learning_pool, learning_played, learning_completed);
    let suggested_weights = SuggestedWeights {
        steamcharts: suggested_source_weight(1.2, behavior_multipliers[&SourceId::Steamcharts]),
        steamdb: suggested_source_weight(1.15, behavior_multipliers[&SourceId::Steamdb]),
        twitch: suggested_source_weight(1.0, behavior_multipliers[&SourceId::Twitchmetrics]),
        steam_import: suggested_source_weight(1.35, behavior_multipliers[&SourceId::SteamImport]),
        manual: suggested_source_weight(0.9, behavior_multipliers[&SourceId::Manual]),
        scanned: suggested_source_weight(1.0, behavior_multipliers[&SourceId::Scan]),
    };
    let mode = SelectionMode::from_toggles(weighted_mode, adaptive_recommendations);
    let raw_weights = spin_pool
        .iter()
        .map(|entry| match mode {
            SelectionMode::Equal => 1.0,
            SelectionMode::Weighted => entry.weight,
            SelectionMode::Adaptive => {
                entry.weight * average_source_multiplier(&entry.source_ids, &behavior_multipliers)
            }
        })
        .collect::<Vec<_>>();
    let adaptive_spin_weights = calculate_effective_weights(&raw_weights, spin_pool.len());
    DerivedWheelData {
        base_count: full_pool.len(),
        status_excluded_count: full_pool.len() - status_pool.len(),
        cooldown_excluded_count: status_pool.len() - spin_pool.len(),
        spin_pool,
        cooldown_exhausted,
        wheel_background,
        wheel_labels,
        behavior_signal_count,
        suggested_weights,
        adaptive_spin_weights,
    }
}

pub(crate) fn calculate_effective_weights(input: &[f64], count: usize) -> Vec<f64> {
    let mut weights = if input.len() == count {
        input
            .iter()
            .map(|weight| {
                if weight.is_finite() && *weight > 0.0 {
                    *weight
                } else {
                    0.0
                }
            })
            .collect::<Vec<_>>()
    } else {
        vec![0.0; count]
    };
    let total = weights.iter().sum::<f64>();
    if total == 0.0 {
        weights.fill(1.0);
    } else if !total.is_finite() {
        let maximum = weights.iter().copied().fold(0.0, f64::max);
        weights.iter_mut().for_each(|weight| *weight /= maximum);
    }
    weights
}

fn draw_weighted_index(weights: &[f64], unit: f64) -> Option<usize> {
    let total = weights.iter().sum::<f64>();
    if total <= 0.0 {
        return None;
    }
    let mut cursor = (if unit.is_finite() {
        unit.clamp(0.0, 1.0 - f64::EPSILON)
    } else {
        0.0
    }) * total;
    let mut last_positive = None;
    for (index, weight) in weights.iter().copied().enumerate() {
        if weight <= 0.0 {
            continue;
        }
        last_positive = Some(index);
        if cursor < weight {
            return Some(index);
        }
        cursor -= weight;
    }
    last_positive
}

pub(crate) fn pick_weighted_index(weights: &[f64], rng: &mut impl rand::Rng) -> usize {
    let effective = calculate_effective_weights(weights, weights.len());
    draw_weighted_index(&effective, rand::RngExt::random::<f64>(rng)).unwrap_or(0)
}
pub(crate) fn spin_target_rotation(
    count: usize,
    selected_index: usize,
    current_rotation: f64,
    revolutions: f64,
    jitter_ratio: f64,
    jitter_unit: f64,
) -> f64 {
    if count == 0 {
        return current_rotation;
    }
    debug_assert!(selected_index < count);
    let segment = 360.0 / count as f64;
    let winner_center = selected_index as f64 * segment + segment / 2.0;
    let bounded_jitter = jitter_ratio.clamp(0.0, 0.49);
    let jitter = (jitter_unit * 2.0 - 1.0) * segment * bounded_jitter;
    let target_orientation = (-winner_center + jitter).rem_euclid(360.0);
    let forward_offset =
        (target_orientation - current_rotation.rem_euclid(360.0)).rem_euclid(360.0);
    let whole_turns = revolutions.clamp(0.5, 16.0).round().max(1.0);
    current_rotation + 360.0 * whole_turns + forward_offset
}

#[cfg(test)]
mod tests {
    use super::{
        build_weighted_pool, derive_wheel_data, exclude_statused_games, spin_target_rotation,
        take_spin_result, SpinOperation,
    };
    use crate::provenance::{
        observe_sources, InstallationStatus, LauncherId, OwnershipStatus, ScanCandidate,
        ScanEvidence, ScanEvidenceKind, SourceId,
    };
    use crate::{
        online_data_from_contract, GameItem, ManualGameRecord, SpinHistoryItem,
        TopGamesPayloadContract, WeightedPoolGame,
    };

    #[test]
    fn canonical_link_merges_manual_contribution_but_not_other_same_title_provider() {
        let manual: Vec<_> = ["manual:one", "manual:two"]
            .iter()
            .map(|id| ManualGameRecord {
                id: id.to_string(),
                name: "Echo".into(),
            })
            .collect();
        let imported: Vec<_> = [101, 202]
            .iter()
            .map(|id| GameItem {
                name: "Echo".into(),
                app_id: Some(*id),
                ..Default::default()
            })
            .collect();
        let links = std::collections::BTreeMap::from([
            (
                "manual:one".into(),
                crate::categories::GameAttributes {
                    linked_to: Some("steam:101".into()),
                    ..Default::default()
                },
            ),
            (
                "manual:two".into(),
                crate::categories::GameAttributes {
                    linked_to: Some("steam:101".into()),
                    ..Default::default()
                },
            ),
        ]);
        let pool = super::build_weighted_pool_with_links(
            false,
            false,
            false,
            true,
            true,
            false,
            true,
            1.0,
            1.0,
            1.0,
            1.35,
            0.9,
            1.0,
            &[],
            &[],
            &[],
            &imported,
            &manual,
            &[],
            false,
            1.0,
            &[],
            &links,
        );
        assert_eq!(pool.len(), 2);
        let canonical = pool.iter().find(|game| game.id == "steam:101").unwrap();
        assert!((canonical.weight - 2.25).abs() < 0.0001);
        assert!(canonical.source_ids.contains(&SourceId::Manual));
        assert!(canonical.source_ids.contains(&SourceId::SteamImport));
        let status = crate::identity::canonical_ids(&["manual:one".into()], &links);
        let eligible = super::derive_selection_data(&pool, &[], 0, true, false, &status, &[]);
        assert_eq!(eligible.spin_pool[0].id, "steam:202");
    }
    #[test]
    fn wheel_reveal_visuals_are_bounded_at_large_pool_sizes() {
        for count in [0, 1, 2, 6, 12, 50, 500, 5000] {
            let pool: Vec<_> = (0..count)
                .map(|index| WeightedPoolGame {
                    id: format!("manual:large-{index}"),
                    name: format!("Long synthetic title {index}"),
                    display_name: format!("Long synthetic title {index}"),
                    weight: 1.0,
                    ..Default::default()
                })
                .collect();
            let derived = super::derive_selection_data(&pool, &[], 0, false, false, &[], &[]);
            assert_eq!(derived.spin_pool.len(), count);
            assert_eq!(derived.adaptive_spin_weights.len(), count);
            assert_eq!(
                derived.wheel_labels.len(),
                if count > 50 { 0 } else { count }
            );
            assert!(derived.wheel_background.len() < 5000);
            if count == 50 {
                assert_eq!(derived.wheel_labels[0].2, "1");
            }
        }
    }
    #[test]
    fn synthetic_large_pool_timings() {
        use crate::{categories::GameAttributes, filters::LocalFilters};
        use std::time::Instant;
        for count in [100_usize, 1000, 5000] {
            let records: Vec<_> = (0..count)
                .map(|index| ManualGameRecord {
                    id: format!("manual:perf-{index}"),
                    name: format!("Synthetic game {index}"),
                })
                .collect();
            let filters = LocalFilters {
                genres: vec!["shooter".into()],
                play_modes: vec!["single-player".into()],
                ..Default::default()
            };
            let classification = GameAttributes {
                genres: Some(vec!["shooter".into()]),
                play_modes: Some(vec!["single-player".into()]),
                ..Default::default()
            };
            let start = Instant::now();
            let pool = build_weighted_pool(
                false,
                false,
                false,
                false,
                true,
                false,
                false,
                1.0,
                1.0,
                1.0,
                1.0,
                1.0,
                1.0,
                &[],
                &[],
                &[],
                &[],
                &records,
                &[],
            );
            let build = start.elapsed();
            let filter_start = Instant::now();
            let selected: Vec<_> = pool
                .iter()
                .enumerate()
                .filter(|(index, game)| {
                    filters.matches(game, None, (*index % 2 == 0).then_some(&classification))
                })
                .map(|(_, game)| game.clone())
                .collect();
            let filtering = filter_start.elapsed();
            let derive_start = Instant::now();
            let derived = super::derive_selection_data(&selected, &[], 0, false, false, &[], &[]);
            let derive = derive_start.elapsed();
            assert_eq!(pool.len(), count);
            assert_eq!(selected.len(), count / 2);
            assert_eq!(derived.spin_pool.len(), count / 2);
            assert_eq!(derived.adaptive_spin_weights, vec![1.0; count / 2]);
            println!("Desktop synthetic {count}: build={:.3}ms category_filter={:.3}ms derive={:.3}ms eligible={}",build.as_secs_f64()*1000.0,filtering.as_secs_f64()*1000.0,derive.as_secs_f64()*1000.0,derived.spin_pool.len());
        }
    }
    #[test]
    fn shared_feed_keeps_distinct_same_title_app_ids_through_desktop_pool() {
        let feed: TopGamesPayloadContract = serde_json::from_str(include_str!(
            "../../../tests/fixtures/top-games-identity.json"
        ))
        .expect("synthetic feed must parse");
        let online = online_data_from_contract(feed);
        assert_eq!(
            online.steamdb.len(),
            2,
            "adapter must retain both SteamDB App IDs"
        );
        let pool = build_weighted_pool(
            true,
            true,
            false,
            false,
            false,
            false,
            false,
            1.0,
            1.0,
            1.0,
            1.0,
            1.0,
            1.0,
            &online.steamcharts,
            &online.steamdb,
            &[],
            &[],
            &[],
            &[],
        );
        assert_eq!(
            pool.len(),
            2,
            "matching App ID merges while a different ID stays separate"
        );
        assert_eq!(
            pool.iter().map(|item| item.id.as_str()).collect::<Vec<_>>(),
            vec!["steam:10101", "steam:20202"]
        );
        assert_eq!(pool[0].sources, ["SteamCharts", "SteamDB"]);
        assert_eq!(
            pool[0].source_ids,
            [SourceId::Steamcharts, SourceId::Steamdb]
        );
        let operation = SpinOperation::new(
            10,
            &pool,
            &[1.0, 1.0],
            0,
            &[],
            "synthetic-gradient",
            "synthetic-transition",
        );
        assert_eq!(operation.winner.id.as_deref(), Some("steam:10101"));
        let next = derive_wheel_data(&pool, &[operation.winner], 1, false);
        assert_eq!(
            next.spin_pool
                .iter()
                .map(|item| item.id.as_str())
                .collect::<Vec<_>>(),
            vec!["steam:20202"]
        );
        let legacy = SpinHistoryItem {
            choice_method: None,
            spun_at: None,
            url: None,
            id: None,
            name: "Echo Harbor".into(),
            display_name: "Echo Harbor".into(),
            sources: "SteamDB".into(),
            source_ids: vec![SourceId::Steamdb],
            odds: 0.5,
        };
        let legacy_next = derive_wheel_data(&pool, &[legacy], 1, false);
        assert!(
            legacy_next.cooldown_exhausted,
            "a name-only legacy result still blocks both equal titles"
        );
    }

    #[test]
    fn desktop_pool_keeps_trend_import_and_local_candidate_evidence_separate() {
        let trend = GameItem {
            name: "Echo Harbor".into(),
            rank: Some(1),
            score: None,
            app_id: Some(10101),
            metadata: Default::default(),
        };
        let evidence = ScanEvidence {
            launcher: LauncherId::Generic,
            kind: ScanEvidenceKind::DirectoryName,
        };
        let scanned = ScanCandidate {
            stable_id: None,
            name: "Echo Harbor".into(),
            evidence: vec![evidence],
        };
        let pool = build_weighted_pool(
            true,
            false,
            false,
            true,
            false,
            true,
            false,
            1.0,
            1.0,
            1.0,
            1.0,
            1.0,
            1.0,
            &[trend.clone()],
            &[],
            &[],
            &[trend],
            &[],
            &[scanned],
        );
        assert_eq!(pool.len(), 2);
        let imported = pool.iter().find(|game| game.id == "steam:10101").unwrap();
        assert_eq!(
            imported.source_ids,
            [SourceId::Steamcharts, SourceId::SteamImport]
        );
        let imported_observations = observe_sources(&imported.source_ids, &imported.scan_evidence);
        assert_eq!(
            imported_observations.ownership,
            OwnershipStatus::ObservedSteamImport
        );
        assert_eq!(
            imported_observations.installation,
            InstallationStatus::Unknown
        );

        let local = pool
            .iter()
            .find(|game| game.source_ids == [SourceId::Scan])
            .unwrap();
        assert_eq!(local.scan_evidence, [evidence]);
        let local_observations = observe_sources(&local.source_ids, &local.scan_evidence);
        assert_eq!(local_observations.ownership, OwnershipStatus::Unknown);
        assert_eq!(
            local_observations.installation,
            InstallationStatus::Candidate
        );
        let selected_index = pool.iter().position(|game| game.id == local.id).unwrap();
        let spin = SpinOperation::new(11, &pool, &[1.0, 1.0], selected_index, &[], "", "");
        assert_eq!(spin.winner.source_ids, [SourceId::Scan]);
        let history_json = serde_json::to_string(&spin.winner).unwrap();
        assert!(!history_json.contains("launcher"));
        assert!(!history_json.contains("DirectoryName"));
    }

    #[test]
    fn desktop_manual_ids_keep_equal_titles_distinct_through_cooldown() {
        let fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../../tests/fixtures/selection-edge-cases.json"
        ))
        .unwrap();
        let manual: Vec<ManualGameRecord> =
            serde_json::from_value(fixture["manualGames"].clone()).unwrap();
        let pool = build_weighted_pool(
            false,
            false,
            false,
            false,
            true,
            false,
            false,
            1.0,
            1.0,
            1.0,
            1.0,
            1.0,
            1.0,
            &[],
            &[],
            &[],
            &[],
            &manual,
            &[],
        );
        assert_eq!(pool.len(), 2);
        assert_eq!(pool[0].id, "manual:synthetic-one");
        assert_eq!(pool[1].id, "manual:synthetic-two");
        assert_eq!(pool[0].display_name, "Echo Harbor (1)");
        assert_eq!(pool[1].display_name, "Echo Harbor (2)");
        let result = SpinOperation::new(1, &pool, &[1.0, 1.0], 0, &[], "", "").winner;
        assert_eq!(result.id.as_deref(), Some("manual:synthetic-one"));
        assert_eq!(result.display_name, "Echo Harbor (1)");
        let next = derive_wheel_data(&pool, &[result], 1, false);
        assert_eq!(next.spin_pool.len(), 1);
        assert_eq!(next.spin_pool[0].id, "manual:synthetic-two");

        let renamed = crate::manual_store::rename_manual_record(
            &manual,
            "manual:synthetic-one",
            "New Harbor",
        )
        .unwrap();
        let renamed_pool = build_weighted_pool(
            false,
            false,
            false,
            false,
            true,
            false,
            false,
            1.0,
            1.0,
            1.0,
            1.0,
            1.0,
            1.0,
            &[],
            &[],
            &[],
            &[],
            &renamed,
            &[],
        );
        let prior_history = SpinHistoryItem {
            choice_method: None,
            spun_at: None,
            url: None,
            id: Some("manual:synthetic-one".into()),
            name: "Echo Harbor".into(),
            display_name: "Echo Harbor (1)".into(),
            sources: "Manual".into(),
            source_ids: vec![SourceId::Manual],
            odds: 0.5,
        };
        let after_rename = derive_wheel_data(&renamed_pool, &[prior_history], 1, false);
        assert_eq!(after_rename.spin_pool.len(), 1);
        assert_eq!(after_rename.spin_pool[0].id, "manual:synthetic-two");

        let played = exclude_statused_games(&pool, &["manual:synthetic-one".into()], &[]);
        assert_eq!(
            played
                .iter()
                .map(|entry| entry.id.as_str())
                .collect::<Vec<_>>(),
            vec!["manual:synthetic-two"]
        );
        let completed = exclude_statused_games(&pool, &[], &["manual:synthetic-two".into()]);
        assert_eq!(
            completed
                .iter()
                .map(|entry| entry.id.as_str())
                .collect::<Vec<_>>(),
            vec!["manual:synthetic-one"]
        );
    }

    #[test]
    fn shared_selection_golden_v1() {
        let fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../../tests/fixtures/selection-golden-v1.json"
        ))
        .unwrap();
        let entries = fixture["entries"].as_array().unwrap();
        let games = |source: &str| {
            entries
                .iter()
                .filter(|entry| entry["source"] == source)
                .map(|entry| GameItem {
                    name: entry["name"].as_str().unwrap().to_string(),
                    rank: entry["rank"].as_u64().map(|value| value as usize),
                    app_id: entry["appId"].as_u64(),
                    ..Default::default()
                })
                .collect::<Vec<_>>()
        };
        let manual = entries
            .iter()
            .filter(|entry| entry["source"] == "manual")
            .map(|entry| ManualGameRecord {
                id: entry["id"].as_str().unwrap().to_string(),
                name: entry["name"].as_str().unwrap().to_string(),
            })
            .collect::<Vec<_>>();
        for case in fixture["cases"].as_array().unwrap() {
            let weighted = case["weighted"].as_bool().unwrap();
            let adaptive = case["adaptive"].as_bool().unwrap();
            let pool = build_weighted_pool(
                true,
                true,
                false,
                false,
                true,
                false,
                weighted,
                1.0,
                1.0,
                1.0,
                1.0,
                1.0,
                1.0,
                &games("steamcharts"),
                &games("steamdb"),
                &[],
                &[],
                &manual,
                &[],
            );
            let ids =
                |field: &str| serde_json::from_value::<Vec<String>>(case[field].clone()).unwrap();
            let cooldown = ids("cooldown")
                .into_iter()
                .map(|id| SpinHistoryItem {
                    spun_at: None,
                    url: None,
                    id: Some(id),
                    ..Default::default()
                })
                .collect::<Vec<_>>();
            let derived = super::derive_selection_data(
                &pool,
                &cooldown,
                cooldown.len(),
                weighted,
                adaptive,
                &ids("played"),
                &[],
            );
            let expected = ids("ids");
            assert_eq!(
                derived
                    .spin_pool
                    .iter()
                    .map(|game| game.id.clone())
                    .collect::<Vec<_>>(),
                expected
            );
            assert_eq!(
                derived.status_excluded_count as u64,
                case["statusExcluded"].as_u64().unwrap()
            );
            assert_eq!(
                derived.cooldown_excluded_count as u64,
                case["cooldownExcluded"].as_u64().unwrap()
            );
            let expected_weights: Vec<f64> =
                serde_json::from_value(case["weights"].clone()).unwrap();
            assert_eq!(derived.adaptive_spin_weights.len(), expected_weights.len());
            for (actual, expected) in derived.adaptive_spin_weights.iter().zip(expected_weights) {
                assert!((actual - expected).abs() < 1e-9);
            }
            let selected = super::draw_weighted_index(
                &derived.adaptive_spin_weights,
                case["unit"].as_f64().unwrap(),
            );
            match selected {
                Some(index) => {
                    let operation = SpinOperation::new(
                        1,
                        &derived.spin_pool,
                        &derived.adaptive_spin_weights,
                        index,
                        &[],
                        "",
                        "",
                    )
                    .with_mode(super::SelectionMode::from_toggles(weighted, adaptive));
                    let trace = operation.decision_trace.unwrap();
                    assert_eq!(Some(trace.winner_id.as_str()), case["winner"].as_str());
                    assert_eq!(serde_json::to_value(trace.mode).unwrap(), case["mode"]);
                    assert_eq!(trace.version, 1);
                    assert!(
                        (trace
                            .candidates
                            .iter()
                            .map(|candidate| candidate.odds)
                            .sum::<f64>()
                            - 1.0)
                            .abs()
                            < 1e-9
                    );
                }
                None => assert!(case["winner"].is_null()),
            }
        }
    }

    #[test]
    fn effective_weights_reject_invalid_and_skip_zero_boundaries() {
        let effective =
            super::calculate_effective_weights(&[0.0, -3.0, f64::NAN, f64::INFINITY, 3.0], 5);
        assert_eq!(effective, [0.0, 0.0, 0.0, 0.0, 3.0]);
        assert_eq!(super::draw_weighted_index(&effective, 0.0), Some(4));
        assert_eq!(
            super::calculate_effective_weights(&[0.0, 0.0], 2),
            [1.0, 1.0]
        );
        assert_eq!(super::calculate_effective_weights(&[5.0], 2), [1.0, 1.0]);
        let huge = super::calculate_effective_weights(&[f64::MAX, f64::MAX, 0.0], 3);
        assert_eq!(huge, [1.0, 1.0, 0.0]);
        assert_eq!(super::draw_weighted_index(&huge, 0.5), Some(1));
        assert_eq!(super::draw_weighted_index(&huge, 1.0), Some(1));
        let mut state = 8675309_u32;
        let mut count = 0;
        for _ in 0..10000 {
            state = state.wrapping_mul(1664525).wrapping_add(1013904223);
            if super::draw_weighted_index(&[1.0, 3.0], state as f64 / 4294967296.0) == Some(0) {
                count += 1;
            }
        }
        assert!((count as f64 / 10000.0 - 0.25).abs() < 0.025);
    }
    fn index_at_top_pointer(count: usize, rotation: f64) -> usize {
        ((-rotation).rem_euclid(360.0) / (360.0 / count as f64)).floor() as usize
    }

    #[test]
    fn every_motion_profile_and_bounded_jitter_lands_on_selected_sector() {
        for count in [1, 2, 3, 4, 5, 10, 37] {
            for turns in [10.5, 8.0, 6.4, 2.2] {
                for jitter_unit in [0.0, 0.5, 0.999] {
                    let mut rotation = 90.0;
                    for selected_index in 0..count {
                        let next = spin_target_rotation(
                            count,
                            selected_index,
                            rotation,
                            turns,
                            0.28,
                            jitter_unit,
                        );
                        assert_eq!(
                            index_at_top_pointer(count, next),
                            selected_index,
                            "count={count}, turns={turns}, jitter={jitter_unit}, from={rotation}"
                        );
                        rotation = next;
                    }
                }
            }
        }
    }

    #[test]
    fn spin_operation_freezes_pool_and_can_be_consumed_only_once() {
        let mut pool = vec![
            WeightedPoolGame {
                id: "manual:alpha".into(),
                name: "Alpha".into(),
                display_name: "Alpha".into(),
                sources: vec!["Manual".into()],
                source_ids: vec![SourceId::Manual],
                scan_evidence: vec![],
                metadata_observations: vec![],
                weight: 1.0,
            },
            WeightedPoolGame {
                id: "steam:2".into(),
                name: "Beta".into(),
                display_name: "Beta".into(),
                sources: vec!["Steam Import".into()],
                source_ids: vec![SourceId::SteamImport],
                scan_evidence: vec![],
                metadata_observations: vec![],
                weight: 2.0,
            },
        ];
        let labels = vec![
            (90.0, 0.0, "Alpha".to_string()),
            (270.0, 180.0, "Beta".to_string()),
        ];
        let mut pending = Some(SpinOperation::new(
            7,
            &pool,
            &[1.0, 2.0],
            1,
            &labels,
            "frozen-gradient",
            "transform 760ms ease",
        ));
        pool[1].name = "Changed".into();
        assert_eq!(pending.as_ref().unwrap().eligible[1].name, "Beta");
        assert_eq!(pending.as_ref().unwrap().winner.name, "Beta");
        assert_eq!(
            pending.as_ref().unwrap().winner.id.as_deref(),
            Some("steam:2")
        );
        assert_eq!(pending.as_ref().unwrap().effective_weights, [1.0, 2.0]);
        assert!(take_spin_result(&mut pending, 6).is_none());
        let finished = take_spin_result(&mut pending, 7).unwrap();
        assert_eq!(finished.winner_index, 1);
        assert_eq!(finished.wheel_labels, labels);
        assert_eq!(finished.wheel_background, "frozen-gradient");
        assert_eq!(finished.transition, "transform 760ms ease");
        assert!(take_spin_result(&mut pending, 7).is_none());
    }
}

fn compute_weight(source_weight: f64, rank: Option<usize>) -> f64 {
    let base = if source_weight.is_finite() && source_weight > 0.0 {
        source_weight.min(3.0)
    } else {
        0.0
    };
    let rank_boost = rank
        .filter(|rank| *rank > 0)
        .map(|value| (1.45 - (value.saturating_sub(1) as f64 / 40.0)).max(0.7))
        .unwrap_or(1.0);
    base * rank_boost
}

fn compute_behavior_multipliers(
    pool: &[WeightedPoolGame],
    played_ids: &[String],
    completed_ids: &[String],
) -> (HashMap<SourceId, f64>, usize) {
    let mut signals = HashMap::<&str, f64>::new();
    for id in played_ids {
        signals.insert(id, 1.4);
    }
    for id in completed_ids {
        signals.insert(id, 2.2);
    }
    let mut scores = HashMap::from([
        (SourceId::Steamcharts, 0.0),
        (SourceId::Steamdb, 0.0),
        (SourceId::Twitchmetrics, 0.0),
        (SourceId::Itchio, 0.0),
        (SourceId::SteamImport, 0.0),
        (SourceId::Manual, 0.0),
        (SourceId::Scan, 0.0),
    ]);
    for game in pool {
        if let Some(signal) = signals.get(game.id.as_str()) {
            for source in &game.source_ids {
                *scores.entry(*source).or_insert(0.0) += signal;
            }
        }
    }
    let maximum = scores.values().copied().fold(0.0, f64::max);
    let multipliers = scores
        .into_iter()
        .map(|(source, score)| {
            (
                source,
                if maximum > 0.0 {
                    0.78 + score / maximum * 0.62
                } else {
                    1.0
                },
            )
        })
        .collect();
    (multipliers, signals.len())
}

fn average_source_multiplier(sources: &[SourceId], multipliers: &HashMap<SourceId, f64>) -> f64 {
    sources
        .iter()
        .map(|source| multipliers.get(source).copied().unwrap_or(1.0))
        .sum::<f64>()
        / sources.len().max(1) as f64
}
fn suggested_source_weight(base_weight: f64, multiplier: f64) -> f64 {
    ((base_weight * multiplier).clamp(0.1, 3.0) * 10.0).round() / 10.0
}

fn segment_color(index: usize) -> &'static str {
    const COLORS: [&str; 6] = [
        "var(--slice-a)",
        "var(--slice-b)",
        "var(--slice-c)",
        "var(--slice-d)",
        "var(--slice-e)",
        "var(--slice-f)",
    ];
    COLORS[index % COLORS.len()]
}

fn wheel_gradient(count: usize) -> String {
    let count = if count > 50 { 24 } else { count };
    let mut stops = Vec::new();
    for index in 0..count {
        let start = index as f64 * (360.0 / count as f64);
        let end = (index + 1) as f64 * (360.0 / count as f64);
        stops.push(format!(
            "{} {:.4}deg {:.4}deg",
            segment_color(index),
            start,
            end
        ));
    }
    format!("conic-gradient({})", stops.join(", "))
}
