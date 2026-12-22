//! What DeepSeek costs: the balance left on the account, and an estimate of
//! what a session spent from the tokens it used. DeepSeek has no flat
//! subscription, so usage is money: spent out of what was put in.

use std::time::Duration;

use serde::Serialize;
use serde_json::Value;

use super::{ApiKey, PRO};

const TIMEOUT: Duration = Duration::from_secs(15);

/// US dollars per million tokens: input answered from the cache, input not,
/// and output.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Rate {
    pub cache_hit: f64,
    pub cache_miss: f64,
    pub output: f64,
}

/// DeepSeek's published prices (api-docs.deepseek.com, Models & Pricing).
/// Peak hours are 01:00-04:00 and 06:00-10:00 UTC on weekdays; off-peak is
/// half. Chinese public holidays are off-peak too, which is not known here, so
/// a weekday holiday is estimated high rather than low.
pub fn rate(model: &str, peak: bool) -> Rate {
    let (hit, miss, out) = if model.starts_with(PRO) { (0.022, 0.66, 1.98) } else { (0.003, 0.15, 0.60) };
    let scale = if peak { 2.0 } else { 1.0 };
    Rate { cache_hit: hit * scale, cache_miss: miss * scale, output: out * scale }
}

/// Whether a moment (UTC) is in peak hours: `weekday` counts from Monday as 0.
pub fn is_peak(weekday: u32, hour: u32) -> bool {
    weekday < 5 && ((1..4).contains(&hour) || (6..10).contains(&hour))
}

/// What a turn used, as the API reports it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Tokens {
    pub input: u64,
    pub cache_read: u64,
    pub output: u64,
}

/// An estimate in US dollars. Tokens read from the cache cost a fraction of
/// the rest, which is why a stable start of a prompt saves money.
pub fn cost(model: &str, peak: bool, tokens: Tokens) -> f64 {
    let rate = rate(model, peak);
    (tokens.cache_read as f64 * rate.cache_hit + tokens.input as f64 * rate.cache_miss + tokens.output as f64 * rate.output) / 1_000_000.0
}

/// The account's money, in the currency DeepSeek reports it in.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Balance {
    pub currency: String,
    pub total: f64,
    pub granted: f64,
    pub topped_up: f64,
    /// DeepSeek's own word on whether calls still go through.
    pub available: bool,
}

fn amount(value: &Value) -> Option<f64> {
    value.as_str().and_then(|text| text.trim().parse::<f64>().ok()).or_else(|| value.as_f64()).filter(|number| number.is_finite() && *number >= 0.0)
}

/// The first balance in a `/user/balance` answer, USD first when there are two.
pub fn from_json(value: &Value) -> Option<Balance> {
    let infos = value["balance_infos"].as_array()?;
    let info = infos.iter().find(|info| info["currency"] == "USD").or_else(|| infos.first())?;
    Some(Balance {
        currency: info["currency"].as_str().unwrap_or("USD").to_string(),
        total: amount(&info["total_balance"])?,
        granted: amount(&info["granted_balance"]).unwrap_or(0.0),
        topped_up: amount(&info["topped_up_balance"]).unwrap_or(0.0),
        available: value["is_available"].as_bool().unwrap_or(true),
    })
}

pub fn fetch(base: &str, key: &ApiKey) -> Result<Balance, String> {
    let client = reqwest::blocking::Client::builder().timeout(TIMEOUT).build().map_err(|error| error.to_string())?;
    let response = client.get(format!("{base}/user/balance")).bearer_auth(key.expose()).send().map_err(|error| format!("DeepSeek could not be reached: {error}"))?;
    let status = response.status();
    if status == reqwest::StatusCode::UNAUTHORIZED {
        return Err("DeepSeek did not accept this API key.".into());
    }
    if !status.is_success() {
        return Err(format!("DeepSeek answered {status}."));
    }
    let body: Value = response.json().map_err(|error| format!("DeepSeek's balance could not be read: {error}"))?;
    from_json(&body).ok_or_else(|| "DeepSeek's balance had an unexpected shape.".into())
}

/// Spent out of what the account held: `start` is the total when tracking
/// began, `now` the total now. Never negative (a top-up in between reads as no spending).
pub fn spent(start: f64, now: f64) -> f64 {
    (start - now).max(0.0)
}

/// How far a balance has been used, 0 to 1, for a bar: `held` is the most it
/// has been since tracking began (a top-up raises it).
pub fn used_fraction(held: f64, now: f64) -> f64 {
    if held <= 0.0 { 0.0 } else { (1.0 - now / held).clamp(0.0, 1.0) }
}

#[cfg(test)]
mod tests {
    use super::{super::FLASH, *};
    use serde_json::json;

    #[test]
    fn the_balance_is_asked_of_the_account_endpoint() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let body = r#"{"is_available":true,"balance_infos":[{"currency":"USD","total_balance":"3.50","granted_balance":"0.00","topped_up_balance":"3.50"}]}"#;
        let reply = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = [0u8; 4096];
            let read = stream.read(&mut request).unwrap();
            stream.write_all(reply.as_bytes()).unwrap();
            String::from_utf8_lossy(&request[..read]).into_owned()
        });
        let balance = fetch(&base, &ApiKey::new("sk-secret").unwrap()).unwrap();
        assert_eq!(balance.total, 3.5);
        assert!(server.join().unwrap().to_ascii_lowercase().starts_with("get /user/balance "));
    }

    #[test]
    fn prices_follow_the_model_and_the_hour() {
        assert_eq!(rate(FLASH, false), Rate { cache_hit: 0.003, cache_miss: 0.15, output: 0.60 });
        assert_eq!(rate(PRO, true).output, 3.96);
        assert!(is_peak(0, 1) && is_peak(4, 9) && !is_peak(5, 8) && !is_peak(2, 4) && !is_peak(2, 5) && !is_peak(1, 10));
    }

    #[test]
    fn cost_counts_cached_input_apart() {
        let tokens = Tokens { input: 100_000, cache_read: 900_000, output: 10_000 };
        let flash = cost(FLASH, false, tokens);
        assert!((flash - (900_000.0 * 0.003 + 100_000.0 * 0.15 + 10_000.0 * 0.60) / 1e6).abs() < 1e-12);
        assert!(cost(FLASH, false, Tokens { input: 1_000_000, ..Tokens::default() }) > cost(FLASH, false, Tokens { cache_read: 1_000_000, ..Tokens::default() }) * 40.0);
        assert!(cost(PRO, true, tokens) > flash);
    }

    #[test]
    fn a_balance_answer_is_read() {
        let answer = json!({"is_available": true, "balance_infos": [
            {"currency": "CNY", "total_balance": "50.00", "granted_balance": "0.00", "topped_up_balance": "50.00"},
            {"currency": "USD", "total_balance": "9.40", "granted_balance": "1.40", "topped_up_balance": "8.00"}]});
        let balance = from_json(&answer).unwrap();
        assert_eq!((balance.currency.as_str(), balance.total, balance.granted, balance.topped_up, balance.available), ("USD", 9.4, 1.4, 8.0, true));
        assert!(from_json(&json!({"balance_infos": []})).is_none());
        assert!(from_json(&json!({"balance_infos": [{"currency": "USD", "total_balance": "-1"}]})).is_none());
    }

    #[test]
    fn spending_and_the_bar() {
        assert_eq!(spent(10.0, 7.5), 2.5);
        assert_eq!(spent(10.0, 12.0), 0.0, "a top-up is not spending");
        assert!((used_fraction(10.0, 7.5) - 0.25).abs() < 1e-12);
        assert_eq!(used_fraction(0.0, 0.0), 0.0);
        assert_eq!(used_fraction(10.0, 0.0), 1.0);
    }
}
