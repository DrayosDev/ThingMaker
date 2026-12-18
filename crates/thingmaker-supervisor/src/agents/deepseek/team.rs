//! How DeepSeek sessions take part in a team without spending more tokens
//! than they need to. A team tool's answer reaches the model twice in the
//! shape the protocol gives it, as pretty-printed text and again as
//! structured data; every job report an orchestrator awaits pays for both.
//! A DeepSeek leader gets the compact text alone, which carries the same.

use serde_json::{Value, json};

/// A tool result with its structured copy folded into one compact text.
/// Anything without a structured copy (an error message, say) is unchanged.
pub fn lean_result(mut result: Value) -> Value {
    let Some(structured) = result.as_object_mut().and_then(|object| object.remove("structuredContent")) else {
        return result;
    };
    result["content"] = json!([{ "type": "text", "text": serde_json::to_string(&structured).unwrap_or_default() }]);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_structured_copy_is_folded_into_compact_text() {
        let value = json!({ "job_id": "j1", "status": "succeeded", "report": "Done: src/a.rs" });
        let wide = crate::delegation::mcp::text_result(&value, false);
        let lean = lean_result(wide.clone());
        assert!(lean.get("structuredContent").is_none());
        assert_eq!(lean["isError"], false);
        let text = lean["content"][0]["text"].as_str().unwrap();
        assert_eq!(serde_json::from_str::<Value>(text).unwrap(), value, "the same data");
        assert!(!text.contains('\n'));
        assert!(text.len() * 2 < serde_json::to_string(&wide).unwrap().len(), "less than half the size");
    }

    #[test]
    fn an_error_is_left_alone() {
        let error = crate::delegation::mcp::error_result("no such job");
        assert_eq!(lean_result(error.clone()), error);
    }
}
