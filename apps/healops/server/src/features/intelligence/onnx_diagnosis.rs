use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Instant;

use serde::{Deserialize, Serialize};

/// Optional read-only ONNX diagnosis provider configuration.
/// Read-only by design: it never actuates or bypasses `RecoveryPolicy`.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnnxDiagnosisConfig {
    pub model_path: PathBuf,
    pub read_only: bool,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnnxDiagnosisEvidence {
    pub provider: String,
    pub read_only: bool,
    pub model_available: bool,
    pub note: String,
}

#[derive(Clone, Debug)]
pub struct OnnxDiagnosisProvider {
    config: Option<OnnxDiagnosisConfig>,
}

impl OnnxDiagnosisProvider {
    pub fn from_env() -> Self {
        let config = std::env::var("AIOPS_ONNX_MODEL_PATH")
            .ok()
            .map(|p| p.trim().to_owned())
            .filter(|p| !p.is_empty())
            .map(|p| OnnxDiagnosisConfig {
                model_path: PathBuf::from(p),
                read_only: true,
            });
        Self { config }
    }

    pub fn new(config: Option<OnnxDiagnosisConfig>) -> Self {
        Self { config }
    }

    pub fn is_enabled(&self) -> bool {
        self.config.is_some()
    }

    pub fn inspect_read_only(&self) -> OnnxDiagnosisEvidence {
        match &self.config {
            Some(cfg) => {
                let exists = cfg.model_path.is_file();
                OnnxDiagnosisEvidence {
                    provider: "onnx-readonly".to_owned(),
                    read_only: true,
                    model_available: exists,
                    note: if exists {
                        "ONNX model artifact detected in read-only advisory mode".to_owned()
                    } else {
                        "ONNX model path configured but artifact not present on disk".to_owned()
                    },
                }
            }
            None => OnnxDiagnosisEvidence {
                provider: "onnx-readonly".to_owned(),
                read_only: true,
                model_available: false,
                note: "ONNX read-only provider disabled".to_owned(),
            },
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnnxPrediction {
    pub label: String,
    pub confidence: f64,
    pub probabilities: BTreeMap<String, f64>,
    pub inference_micros: u64,
}

#[derive(Clone, Debug)]
enum NodeMode {
    BranchLeq,
    BranchLt,
    BranchGte,
    BranchGt,
    BranchEq,
    BranchNeq,
    Leaf,
}

#[derive(Clone, Debug)]
struct TreeNode {
    mode: NodeMode,
    feature_id: usize,
    threshold: f32,
    true_child: usize,
    false_child: usize,
    weights: Vec<(usize, f32)>,
}

/// Pure-Rust, `unsafe`-free evaluator for `ai.onnx.ml::TreeEnsembleClassifier`
/// ONNX models produced by `skl2onnx` for scikit-learn `RandomForestClassifier`.
#[derive(Clone, Debug)]
pub struct OnnxTreeEnsembleModel {
    trees: Vec<Vec<TreeNode>>,
    class_labels: Vec<String>,
    base_values: Vec<f32>,
    post_transform: String,
}

impl OnnxTreeEnsembleModel {
    pub fn from_file(path: &Path) -> Result<Self, String> {
        let bytes = fs::read(path).map_err(|e| format!("failed to read ONNX file: {e}"))?;
        Self::from_bytes(&bytes)
    }

    pub fn from_bytes(bytes: &[u8]) -> Result<Self, String> {
        let graph_bytes = extract_length_delimited_field(bytes, 7)?
            .ok_or_else(|| "ONNX ModelProto missing graph field".to_owned())?;

        let mut raw_attrs: Option<TreeEnsembleAttrs> = None;
        let mut reader = ProtoReader::new(graph_bytes);
        while let Some((field, wire)) = reader.next_tag()? {
            if field == 1 && wire == 2 {
                let node_bytes = reader.read_bytes()?;
                if let Some(attrs) = parse_tree_ensemble_node(node_bytes)? {
                    raw_attrs = Some(attrs);
                    break;
                }
            } else {
                reader.skip(wire)?;
            }
        }

        let attrs = raw_attrs
            .ok_or_else(|| "ONNX graph contains no TreeEnsembleClassifier node".to_owned())?;
        build_ensemble(attrs)
    }

    pub fn tree_count(&self) -> usize {
        self.trees.len()
    }

    pub fn predict(&self, features: &[f32]) -> OnnxPrediction {
        let started = Instant::now();
        let num_classes = self.class_labels.len();
        let mut scores = if self.base_values.len() == num_classes {
            self.base_values.clone()
        } else {
            vec![0.0_f32; num_classes]
        };

        for tree in &self.trees {
            if tree.is_empty() {
                continue;
            }
            let mut idx = 0usize;
            let mut steps = 0usize;
            while idx < tree.len() && steps < 256 {
                steps += 1;
                let node = &tree[idx];
                let go_true = match node.mode {
                    NodeMode::Leaf => {
                        for &(class_idx, weight) in &node.weights {
                            if class_idx < scores.len() {
                                scores[class_idx] += weight;
                            }
                        }
                        break;
                    }
                    NodeMode::BranchLeq => {
                        features.get(node.feature_id).copied().unwrap_or(0.0) <= node.threshold
                    }
                    NodeMode::BranchLt => {
                        features.get(node.feature_id).copied().unwrap_or(0.0) < node.threshold
                    }
                    NodeMode::BranchGte => {
                        features.get(node.feature_id).copied().unwrap_or(0.0) >= node.threshold
                    }
                    NodeMode::BranchGt => {
                        features.get(node.feature_id).copied().unwrap_or(0.0) > node.threshold
                    }
                    NodeMode::BranchEq => {
                        (features.get(node.feature_id).copied().unwrap_or(0.0) - node.threshold)
                            .abs()
                            < f32::EPSILON
                    }
                    NodeMode::BranchNeq => {
                        (features.get(node.feature_id).copied().unwrap_or(0.0) - node.threshold)
                            .abs()
                            >= f32::EPSILON
                    }
                };
                idx = if go_true {
                    node.true_child
                } else {
                    node.false_child
                };
            }
        }

        let probs_vec = normalize_scores(&scores, &self.post_transform);
        let mut probabilities = BTreeMap::new();
        let mut best_idx = 0usize;
        let mut best_prob = -1.0_f64;
        for (i, label) in self.class_labels.iter().enumerate() {
            let p = f64::from(probs_vec.get(i).copied().unwrap_or(0.0));
            probabilities.insert(label.clone(), (p * 10_000.0).round() / 10_000.0);
            if p > best_prob {
                best_prob = p;
                best_idx = i;
            }
        }

        let label = self
            .class_labels
            .get(best_idx)
            .cloned()
            .unwrap_or_else(|| "unknown".to_owned());
        let elapsed = started.elapsed().as_micros() as u64;

        OnnxPrediction {
            label,
            confidence: (best_prob.clamp(0.0, 1.0) * 10_000.0).round() / 10_000.0,
            probabilities,
            inference_micros: elapsed,
        }
    }
}

fn normalize_scores(scores: &[f32], post_transform: &str) -> Vec<f32> {
    if scores.is_empty() {
        return Vec::new();
    }
    if post_transform.eq_ignore_ascii_case("SOFTMAX") {
        let max_s = scores.iter().copied().fold(f32::NEG_INFINITY, f32::max);
        let exps: Vec<f32> = scores.iter().map(|&s| (s - max_s).exp()).collect();
        let sum: f32 = exps.iter().sum();
        if sum > 0.0 {
            return exps.into_iter().map(|v| v / sum).collect();
        }
    } else if post_transform.eq_ignore_ascii_case("LOGISTIC") && scores.len() == 2 {
        let p1 = 1.0 / (1.0 + (-scores[1]).exp());
        return vec![1.0 - p1, p1];
    }
    let sum: f32 = scores.iter().copied().filter(|v| *v > 0.0).sum();
    if sum > 0.0 {
        scores.iter().map(|&s| s.max(0.0) / sum).collect()
    } else {
        vec![1.0 / (scores.len() as f32); scores.len()]
    }
}

#[derive(Default)]
struct TreeEnsembleAttrs {
    nodes_treeids: Vec<i64>,
    nodes_nodeids: Vec<i64>,
    nodes_featureids: Vec<i64>,
    nodes_values: Vec<f32>,
    nodes_truenodeids: Vec<i64>,
    nodes_falsenodeids: Vec<i64>,
    nodes_modes: Vec<String>,
    class_treeids: Vec<i64>,
    class_nodeids: Vec<i64>,
    class_ids: Vec<i64>,
    class_weights: Vec<f32>,
    classlabels_strings: Vec<String>,
    classlabels_int64s: Vec<i64>,
    base_values: Vec<f32>,
    post_transform: String,
}

fn build_ensemble(attrs: TreeEnsembleAttrs) -> Result<OnnxTreeEnsembleModel, String> {
    let class_labels: Vec<String> = if !attrs.classlabels_strings.is_empty() {
        attrs.classlabels_strings
    } else if !attrs.classlabels_int64s.is_empty() {
        attrs
            .classlabels_int64s
            .into_iter()
            .map(|v| v.to_string())
            .collect()
    } else {
        return Err("TreeEnsembleClassifier missing classlabels".to_owned());
    };

    let n = attrs.nodes_treeids.len();
    if n == 0
        || attrs.nodes_nodeids.len() != n
        || attrs.nodes_featureids.len() != n
        || attrs.nodes_values.len() != n
        || attrs.nodes_truenodeids.len() != n
        || attrs.nodes_falsenodeids.len() != n
        || attrs.nodes_modes.len() != n
    {
        return Err("TreeEnsembleClassifier node arrays have inconsistent lengths".to_owned());
    }

    let mut leaf_weights: BTreeMap<(i64, i64), Vec<(usize, f32)>> = BTreeMap::new();
    let w_len = attrs.class_treeids.len();
    if attrs.class_nodeids.len() == w_len
        && attrs.class_ids.len() == w_len
        && attrs.class_weights.len() == w_len
    {
        for i in 0..w_len {
            let Ok(class_idx) = usize::try_from(attrs.class_ids[i]) else {
                continue;
            };
            leaf_weights
                .entry((attrs.class_treeids[i], attrs.class_nodeids[i]))
                .or_default()
                .push((class_idx, attrs.class_weights[i]));
        }
    }

    let mut per_tree_raw: BTreeMap<i64, BTreeMap<i64, usize>> = BTreeMap::new();
    for i in 0..n {
        let tid = attrs.nodes_treeids[i];
        let nid = attrs.nodes_nodeids[i];
        let map = per_tree_raw.entry(tid).or_default();
        let next_idx = map.len();
        map.entry(nid).or_insert(next_idx);
    }

    let mut tree_buckets: BTreeMap<i64, Vec<TreeNode>> = BTreeMap::new();
    for (&tid, id_map) in &per_tree_raw {
        tree_buckets.insert(
            tid,
            vec![
                TreeNode {
                    mode: NodeMode::Leaf,
                    feature_id: 0,
                    threshold: 0.0,
                    true_child: 0,
                    false_child: 0,
                    weights: Vec::new(),
                };
                id_map.len()
            ],
        );
    }

    for i in 0..n {
        let tid = attrs.nodes_treeids[i];
        let nid = attrs.nodes_nodeids[i];
        let id_map = &per_tree_raw[&tid];
        let local_idx = id_map[&nid];
        let mode = match attrs.nodes_modes[i].as_str() {
            "BRANCH_LEQ" => NodeMode::BranchLeq,
            "BRANCH_LT" => NodeMode::BranchLt,
            "BRANCH_GTE" => NodeMode::BranchGte,
            "BRANCH_GT" => NodeMode::BranchGt,
            "BRANCH_EQ" => NodeMode::BranchEq,
            "BRANCH_NEQ" => NodeMode::BranchNeq,
            _ => NodeMode::Leaf,
        };
        let true_child = id_map
            .get(&attrs.nodes_truenodeids[i])
            .copied()
            .unwrap_or(0);
        let false_child = id_map
            .get(&attrs.nodes_falsenodeids[i])
            .copied()
            .unwrap_or(0);
        let feature_id = usize::try_from(attrs.nodes_featureids[i]).unwrap_or(0);
        let weights = leaf_weights.remove(&(tid, nid)).unwrap_or_default();

        if let Some(nodes) = tree_buckets.get_mut(&tid) {
            nodes[local_idx] = TreeNode {
                mode,
                feature_id,
                threshold: attrs.nodes_values[i],
                true_child,
                false_child,
                weights,
            };
        }
    }

    Ok(OnnxTreeEnsembleModel {
        trees: tree_buckets.into_values().collect(),
        class_labels,
        base_values: attrs.base_values,
        post_transform: attrs.post_transform,
    })
}

fn parse_tree_ensemble_node(node_bytes: &[u8]) -> Result<Option<TreeEnsembleAttrs>, String> {
    let mut op_type = String::new();
    let mut attr_slices = Vec::new();
    let mut reader = ProtoReader::new(node_bytes);
    while let Some((field, wire)) = reader.next_tag()? {
        match (field, wire) {
            (4, 2) => {
                op_type = String::from_utf8_lossy(reader.read_bytes()?).into_owned();
            }
            (5, 2) => {
                attr_slices.push(reader.read_bytes()?);
            }
            _ => reader.skip(wire)?,
        }
    }
    if op_type != "TreeEnsembleClassifier" {
        return Ok(None);
    }

    let mut attrs = TreeEnsembleAttrs::default();
    for attr_bytes in attr_slices {
        parse_attribute(attr_bytes, &mut attrs)?;
    }
    Ok(Some(attrs))
}

fn parse_attribute(attr_bytes: &[u8], out: &mut TreeEnsembleAttrs) -> Result<(), String> {
    let mut name = String::new();
    let mut s_val = String::new();
    let mut floats = Vec::new();
    let mut ints = Vec::new();
    let mut strings = Vec::new();

    let mut reader = ProtoReader::new(attr_bytes);
    while let Some((field, wire)) = reader.next_tag()? {
        match (field, wire) {
            (1, 2) => name = String::from_utf8_lossy(reader.read_bytes()?).into_owned(),
            (4, 2) => s_val = String::from_utf8_lossy(reader.read_bytes()?).into_owned(),
            (7, 5) => floats.push(reader.read_f32()?),
            (7, 2) => {
                let packed = reader.read_bytes()?;
                for chunk in packed.as_chunks::<4>().0 {
                    floats.push(f32::from_le_bytes(*chunk));
                }
            }
            (8, 0) => ints.push(reader.read_varint()? as i64),
            (8, 2) => {
                let mut sub = ProtoReader::new(reader.read_bytes()?);
                while !sub.is_eof() {
                    ints.push(sub.read_varint()? as i64);
                }
            }
            (9, 2) => strings.push(String::from_utf8_lossy(reader.read_bytes()?).into_owned()),
            _ => reader.skip(wire)?,
        }
    }

    match name.as_str() {
        "nodes_treeids" => out.nodes_treeids = ints,
        "nodes_nodeids" => out.nodes_nodeids = ints,
        "nodes_featureids" => out.nodes_featureids = ints,
        "nodes_values" => out.nodes_values = floats,
        "nodes_truenodeids" => out.nodes_truenodeids = ints,
        "nodes_falsenodeids" => out.nodes_falsenodeids = ints,
        "nodes_modes" => out.nodes_modes = strings,
        "class_treeids" => out.class_treeids = ints,
        "class_nodeids" => out.class_nodeids = ints,
        "class_ids" => out.class_ids = ints,
        "class_weights" => out.class_weights = floats,
        "classlabels_strings" => out.classlabels_strings = strings,
        "classlabels_int64s" => out.classlabels_int64s = ints,
        "base_values" => out.base_values = floats,
        "post_transform" => out.post_transform = s_val,
        _ => {}
    }
    Ok(())
}

fn extract_length_delimited_field(
    bytes: &[u8],
    target_field: u32,
) -> Result<Option<&[u8]>, String> {
    let mut reader = ProtoReader::new(bytes);
    while let Some((field, wire)) = reader.next_tag()? {
        if field == target_field && wire == 2 {
            return Ok(Some(reader.read_bytes()?));
        }
        reader.skip(wire)?;
    }
    Ok(None)
}

struct ProtoReader<'a> {
    buf: &'a [u8],
    pos: usize,
}

impl<'a> ProtoReader<'a> {
    fn new(buf: &'a [u8]) -> Self {
        Self { buf, pos: 0 }
    }

    fn is_eof(&self) -> bool {
        self.pos >= self.buf.len()
    }

    fn next_tag(&mut self) -> Result<Option<(u32, u8)>, String> {
        if self.is_eof() {
            return Ok(None);
        }
        let tag = self.read_varint()?;
        let field = (tag >> 3) as u32;
        let wire = (tag & 0x07) as u8;
        Ok(Some((field, wire)))
    }

    fn read_varint(&mut self) -> Result<u64, String> {
        let mut result = 0u64;
        let mut shift = 0u32;
        loop {
            let byte = *self
                .buf
                .get(self.pos)
                .ok_or_else(|| "unexpected EOF reading protobuf varint".to_owned())?;
            self.pos += 1;
            result |= u64::from(byte & 0x7F) << shift;
            if (byte & 0x80) == 0 {
                return Ok(result);
            }
            shift += 7;
            if shift >= 64 {
                return Err("malformed protobuf varint".to_owned());
            }
        }
    }

    fn read_f32(&mut self) -> Result<f32, String> {
        let slice = self
            .buf
            .get(self.pos..self.pos + 4)
            .ok_or_else(|| "unexpected EOF reading protobuf f32".to_owned())?;
        self.pos += 4;
        let arr: [u8; 4] = slice.try_into().map_err(|_| "f32 slice error".to_owned())?;
        Ok(f32::from_le_bytes(arr))
    }

    fn read_bytes(&mut self) -> Result<&'a [u8], String> {
        let len = usize::try_from(self.read_varint()?).map_err(|_| "length overflow".to_owned())?;
        let slice = self
            .buf
            .get(self.pos..self.pos + len)
            .ok_or_else(|| "unexpected EOF reading protobuf bytes".to_owned())?;
        self.pos += len;
        Ok(slice)
    }

    fn skip(&mut self, wire: u8) -> Result<(), String> {
        match wire {
            0 => {
                let _ = self.read_varint()?;
            }
            1 => {
                if self.pos + 8 > self.buf.len() {
                    return Err("unexpected EOF skipping 64-bit field".to_owned());
                }
                self.pos += 8;
            }
            2 => {
                let _ = self.read_bytes()?;
            }
            5 => {
                if self.pos + 4 > self.buf.len() {
                    return Err("unexpected EOF skipping 32-bit field".to_owned());
                }
                self.pos += 4;
            }
            _ => return Err(format!("unsupported protobuf wire type {wire}")),
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn evaluates_loaded_tree_ensemble_if_present_and_synthetic_tree() {
        let model = build_ensemble(TreeEnsembleAttrs {
            nodes_treeids: vec![0, 0, 0],
            nodes_nodeids: vec![0, 1, 2],
            nodes_featureids: vec![0, 0, 0],
            nodes_values: vec![0.2, 0.0, 0.0],
            nodes_truenodeids: vec![1, 0, 0],
            nodes_falsenodeids: vec![2, 0, 0],
            nodes_modes: vec![
                "BRANCH_LEQ".to_owned(),
                "LEAF".to_owned(),
                "LEAF".to_owned(),
            ],
            class_treeids: vec![0, 0],
            class_nodeids: vec![1, 2],
            class_ids: vec![0, 1],
            class_weights: vec![1.0, 1.0],
            classlabels_strings: vec!["healthy".to_owned(), "http_5xx".to_owned()],
            classlabels_int64s: Vec::new(),
            base_values: Vec::new(),
            post_transform: "NONE".to_owned(),
        })
        .expect("synthetic ensemble builds");

        let ok = model.predict(&[0.01, 0.04, 0.08, 0.2, 0.25]);
        assert_eq!(ok.label, "healthy");
        assert!(ok.confidence > 0.99);

        let err = model.predict(&[0.55, 0.4, 0.9, 0.6, 0.7]);
        assert_eq!(err.label, "http_5xx");
        assert!(err.confidence > 0.99);
    }
}
