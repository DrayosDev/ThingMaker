//! The models DeepSeek offers, read from its `/models` endpoint, with a short
//! list to fall back on when it cannot be asked (no key yet, no network).

use std::time::Duration;

use serde_json::Value;

use super::{ApiKey, FLASH, PRO};
use crate::agents::auth::ProviderModel;

const TIMEOUT: Duration = Duration::from_secs(15);

fn model(id: &str, name: &str, description: &str, efforts: Vec<String>, default_effort: Option<String>, input_image: bool) -> ProviderModel {
    ProviderModel {
        id: id.into(),
        name: name.into(),
        description: Some(description.into()),
        needs_credits: true,
        efforts,
        default_effort,
        input_image,
        is_default: false,
    }
}

/// What is offered before DeepSeek has been asked, and when it cannot be.
pub fn fallback() -> Vec<ProviderModel> {
    let efforts = || vec!["high".to_string(), "max".to_string()];
    let mut flash = model(FLASH, "DeepSeek Flash", "Quick and cheap · 1M context · reads images", efforts(), Some("high".into()), true);
    flash.is_default = true;
    vec![flash, model(PRO, "DeepSeek V4 Pro", "Deeper reasoning · 1M context · text only", efforts(), Some("high".into()), false)]
}

fn readable(id: &str) -> String {
    id.split('-').map(|word| {
        let mut chars = word.chars();
        chars.next().map(|first| first.to_uppercase().collect::<String>() + chars.as_str()).unwrap_or_default()
    }).collect::<Vec<_>>().join(" ")
}

/// The models in a `/models` answer. Ids that do not look like a model id,
/// and anything but chat models, are left out; the quick one comes first.
pub fn from_json(value: &Value) -> Vec<ProviderModel> {
    let mut out: Vec<ProviderModel> = value["data"].as_array().into_iter().flatten().filter_map(|entry| {
        let id = entry["id"].as_str()?;
        let plain = !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '.' | '_'));
        if !plain || !id.starts_with("deepseek") || entry["output_modalities"].as_array().is_some_and(|kinds| !kinds.iter().any(|kind| kind == "text")) {
            return None;
        }
        let efforts: Vec<String> = entry["effort"]["supported_levels"].as_array().into_iter().flatten().filter_map(|level| level.as_str().map(String::from)).collect();
        let default_effort = entry["effort"]["default_level"].as_str().map(String::from);
        let image = entry["input_modalities"].as_array().is_some_and(|kinds| kinds.iter().any(|kind| kind == "image"));
        let name = entry["name"].as_str().map(String::from).unwrap_or_else(|| readable(id));
        let context = entry["context_window"].as_u64().filter(|tokens| *tokens > 0).map(|tokens| format!("{}k context", tokens / 1000)).unwrap_or_else(|| "long context".into());
        let facts = format!("{context} · {}", if image { "reads images" } else { "text only" });
        Some(model(id, &name, &facts, efforts, default_effort, image))
    }).collect();
    out.sort_by_key(|entry| entry.id != FLASH);
    if let Some(first) = out.first_mut() {
        first.is_default = true;
    }
    out
}

/// Asks DeepSeek which models the key can use.
pub fn fetch(base: &str, key: &ApiKey) -> Result<Vec<ProviderModel>, String> {
    let client = reqwest::blocking::Client::builder().timeout(TIMEOUT).build().map_err(|error| error.to_string())?;
    let response = client.get(format!("{base}/models")).bearer_auth(key.expose()).send().map_err(|error| format!("DeepSeek could not be reached: {error}"))?;
    let status = response.status();
    if status == reqwest::StatusCode::UNAUTHORIZED {
        return Err("DeepSeek did not accept this API key.".into());
    }
    if !status.is_success() {
        return Err(format!("DeepSeek answered {status}."));
    }
    let body: Value = response.json().map_err(|error| format!("DeepSeek's model list could not be read: {error}"))?;
    let models = from_json(&body);
    if models.is_empty() { Err("DeepSeek listed no models for this key.".into()) } else { Ok(models) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;


    /// One answer served once on this computer, and the request it was asked.
    fn serve(status: &str, body: &str) -> (String, std::thread::JoinHandle<String>) {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let reply = format!("HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
        let handle = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = [0u8; 4096];
            let read = stream.read(&mut request).unwrap();
            stream.write_all(reply.as_bytes()).unwrap();
            String::from_utf8_lossy(&request[..read]).into_owned()
        });
        (base, handle)
    }

    #[test]
    fn asking_sends_the_key_and_reads_the_answer() {
        let (base, request) = serve("200 OK", r#"{"data":[{"id":"deepseek-flash"}]}"#);
        let models = fetch(&base, &ApiKey::new("sk-secret").unwrap()).unwrap();
        assert_eq!(models.len(), 1);
        let request = request.join().unwrap().to_ascii_lowercase();
        assert!(request.starts_with("get /models "));
        assert!(request.contains("authorization: bearer sk-secret"));
    }

    #[test]
    fn a_refused_key_and_a_failing_server_are_told_apart() {
        let (base, _) = serve("401 Unauthorized", "{}");
        assert!(fetch(&base, &ApiKey::new("bad").unwrap()).unwrap_err().contains("did not accept"));
        let (base, _) = serve("500 Internal Server Error", "{}");
        assert!(fetch(&base, &ApiKey::new("k").unwrap()).unwrap_err().contains("500"));
        let (base, _) = serve("200 OK", "{\"data\":[]}");
        assert!(fetch(&base, &ApiKey::new("k").unwrap()).unwrap_err().contains("no models"));
    }

    #[test]
    fn the_fallback_has_both_models_and_one_default() {
        let models = fallback();
        assert_eq!(models.iter().map(|m| m.id.as_str()).collect::<Vec<_>>(), [FLASH, PRO]);
        assert_eq!(models.iter().filter(|m| m.is_default).count(), 1);
        assert!(models[0].input_image && !models[1].input_image);
    }

    #[test]
    fn a_model_list_becomes_the_picker() {
        let answer = json!({"object": "list", "data": [
            {"id": "deepseek-v4-pro", "object": "model", "owned_by": "deepseek", "context_window": 1000000, "input_modalities": ["text"], "output_modalities": ["text"], "effort": {"supported_levels": ["high", "max"], "default_level": "high"}},
            {"id": "deepseek-flash", "name": "DeepSeek Flash", "context_window": 1000000, "input_modalities": ["text", "image"], "output_modalities": ["text"]},
            {"id": "deepseek-tts", "output_modalities": ["audio"]},
            {"id": "other-model"},
            {"id": "deepseek bad id"},
        ]});
        let models = from_json(&answer);
        assert_eq!(models.iter().map(|m| m.id.as_str()).collect::<Vec<_>>(), [FLASH, PRO], "the quick one first; audio and strangers left out");
        assert!(models[0].is_default && !models[1].is_default);
        assert!(models[0].input_image && !models[1].input_image);
        assert_eq!(models[1].efforts, ["high", "max"]);
        assert_eq!(models[1].name, "Deepseek V4 Pro");
        assert!(models[1].description.as_deref().unwrap().contains("1000k context"));
        assert!(from_json(&json!({})).is_empty());
    }
}
