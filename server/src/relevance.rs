//! Decides whether provider status text describes something that can affect users in the
//! United States. The dashboard serves US sites, so regional problems elsewhere (a French
//! resolver notice, a rerouted Cloudflare data center in India) are reported as notices
//! instead of changing a service's status. Text that names no place is always relevant.

use crate::pattern::js;
use regex::Regex;
use std::sync::LazyLock;

static US_WORDS: LazyLock<Regex> = LazyLock::new(|| {
    js(
        r"\b(united states|north america|alabama|alaska|arizona|arkansas|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new england|north carolina|north dakota|oklahoma|pennsylvania|rhode island|south carolina|south dakota|tennessee|utah|vermont|washington|west virginia|wisconsin|wyoming|americas|global|globally|worldwide|all (?:regions|locations|users|customers)|multi-?region|multiple regions|us-(?:east|west|central|gov)[\w-]*|virginia|ohio|oregon|california|n\. ?virginia|iowa|texas|chicago|dallas|ashburn|new york|boston|atlanta|miami|seattle|denver|phoenix|los angeles|san jose|san francisco|newark|detroit|portland|nashville|richmond|tallahassee|sacramento|albuquerque|kansas city|minneapolis|salt lake city|houston|philadelphia|charlotte|pittsburgh|columbus|las vegas)\b",
        true,
    )
});

static FOREIGN: LazyLock<Regex> = LazyLock::new(|| {
    js(
        r"\b(europe|european|eu|emea|uk|united kingdom|britain|england|london|manchester|dublin|ireland|france|french|paris|marseille|germany|german|frankfurt|berlin|munich|netherlands|amsterdam|belgium|brussels|spain|madrid|portugal|lisbon|italy|milan|rome|switzerland|zurich|austria|vienna|poland|warsaw|sweden|stockholm|norway|oslo|denmark|copenhagen|finland|helsinki|czech|prague|hungary|budapest|romania|bucharest|bulgaria|sofia|greece|athens|turkey|istanbul|ukraine|kyiv|russia|moscow|asia|asian|apac|asia pacific|japan|tokyo|osaka|china|chinese|beijing|shanghai|hong kong|taiwan|taipei|korea|seoul|singapore|malaysia|kuala lumpur|indonesia|jakarta|philippines|manila|thailand|bangkok|vietnam|india|indian|mumbai|delhi|chennai|bangalore|bengaluru|hyderabad|kolkata|pune|jaipur|agra|kochi|ludhiana|chandigarh|coimbatore|udaipur|ahmedabad|pakistan|karachi|bangladesh|dhaka|sri lanka|nepal|middle east|uae|dubai|abu dhabi|bahrain|qatar|doha|saudi|riyadh|jeddah|israel|tel aviv|iraq|baghdad|iran|kuwait|oman|jordan|africa|african|south africa|johannesburg|cape town|nigeria|lagos|kenya|nairobi|egypt|cairo|morocco|oceania|australia|australian|sydney|melbourne|brisbane|perth|canberra|new zealand|auckland|latin america|south america|caribbean|brazil|brazilian|são paulo|sao paulo|rio de janeiro|argentina|buenos aires|chile|santiago|arica|colombia|bogota|bogotá|peru|lima|ecuador|quito|mexico|mexican|guadalajara|queretaro|querétaro|monterrey|guatemala|honduras|el salvador|costa rica|panama|nicaragua|belize|jamaica|dominican republic|cuba|haiti|bahamas|trinidad|barbados|curaçao|curacao|aruba|paraguay|uruguay|bolivia|venezuela|canada|canadian|toronto|montreal|vancouver|calgary|(?:me|eu|ap|sa|ca|af|il|mx)-(?:central|south|north|east|west|southeast|northeast)-\d)\b",
        true,
    )
});

static AWS_FOREIGN_REGION: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[a-z]{2}(-gov)?-[a-z]+-\d$").unwrap());
static GOOGLE_NAM: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^nam\d").unwrap());

fn is_word(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

/// "US", "USA", "U.S." or "U.S.A." as a code. It must be upper case so "contact us" is not a
/// place, and a sentence-ending period ("…and the US.") does not continue the code.
fn us_code(text: &str) -> bool {
    let bytes = text.as_bytes();
    for start in 0..bytes.len() {
        if bytes[start] != b'U' || (start > 0 && is_word(bytes[start - 1])) {
            continue;
        }
        for code in ["US", "USA", "U.S.", "U.S.A."] {
            if !text[start..].starts_with(code) {
                continue;
            }
            let end = start + code.len();
            // A word boundary is required after a code that ends in a letter.
            let next = bytes.get(end).copied();
            let then = bytes.get(end + 1).copied();
            let followed_by_word = next.is_some_and(is_word);
            let followed_by_dot_word = next == Some(b'.') && then.is_some_and(is_word);
            if !followed_by_word && !followed_by_dot_word {
                return true;
            }
        }
    }
    false
}

fn us(text: &str) -> bool {
    US_WORDS.is_match(text) || us_code(text)
}

fn clean(value: &str) -> String {
    value.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// True when the text names only places outside the United States.
pub fn foreign_only(parts: &[&str]) -> bool {
    let joined = parts
        .iter()
        .filter(|p| !p.is_empty())
        .copied()
        .collect::<Vec<_>>()
        .join(" ");
    let text = clean(&joined);
    !text.is_empty() && FOREIGN.is_match(&text) && !us(&text)
}

/// Statuspage component relevance: its own name first, then its group.
pub fn component_relevant(name: &str, group_name: &str) -> bool {
    let name = clean(name);
    if us(&name) {
        return true;
    }
    if FOREIGN.is_match(&name) {
        return false;
    }
    !foreign_only(&[group_name])
}

/// AWS region codes and names: us-*, us-gov-* and global events are relevant.
pub fn aws_region_relevant(region: &str, name: &str) -> bool {
    let code = clean(region).to_lowercase();
    if code == "global" || code.starts_with("us-") {
        return true;
    }
    if code.is_empty() {
        return !foreign_only(&[name]);
    }
    if AWS_FOREIGN_REGION.is_match(&code) {
        return false;
    }
    !foreign_only(&[if name.is_empty() { &code } else { name }])
}

/// A Google Cloud location: its id ("us-central1", "global") and title.
pub struct GoogleLocation {
    pub id: String,
    pub title: String,
}

/// Google Cloud incidents are relevant when any affected location is in the US or global.
pub fn google_location_relevant(locations: &[GoogleLocation]) -> bool {
    locations.is_empty()
        || locations.iter().any(|l| {
            let id = clean(&l.id).to_lowercase();
            id.is_empty()
                || id == "global"
                || id == "us"
                || id == "multi-region"
                || id.starts_with("us-")
                || GOOGLE_NAM.is_match(&id)
                || us(&clean(&l.title))
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn foreign_places_are_notices_and_unplaced_or_us_text_counts() {
        assert!(foreign_only(&[
            "Quad9 No Longer Serving French Users. Contact us with questions."
        ]));
        assert!(foreign_only(&["Ahmedabad, India - (AMD)"]));
        assert!(!foreign_only(&["Edge Delivery Issues"]));
        assert!(!foreign_only(&[
            "Degraded performance in Europe and US East"
        ]));
        assert!(!foreign_only(&["North America with Possible Impact"]));
        assert!(!component_relevant(
            "Guatemala City, Guatemala - (GUA)",
            "North America"
        ));
        assert!(component_relevant(
            "Norfolk, United States - (ORF)",
            "North America"
        ));
        assert!(component_relevant(
            "Workers",
            "Cloudflare Sites and Services"
        ));
        assert!(!aws_region_relevant("me-central-1", "UAE"));
        assert!(aws_region_relevant("us-east-1", "N. Virginia"));
        assert!(aws_region_relevant("", "Global"));
    }

    #[test]
    fn sentence_ending_us_and_shared_place_names() {
        assert!(!foreign_only(&[
            "Degraded performance for customers in Europe and the US."
        ]));
        assert!(!foreign_only(&[
            "Outage affecting New Mexico and New England customers"
        ]));
        assert!(foreign_only(&["Mexico City data center rerouted"]));
        assert!(!aws_region_relevant("", "Europe (Frankfurt)"));
        assert!(us_code("Serving the U.S. today"));
        assert!(us_code("USA"));
        assert!(!us_code("USB devices"));
        assert!(!us_code("contact us"));
    }

    #[test]
    fn google_locations() {
        let loc = |id: &str| GoogleLocation {
            id: id.into(),
            title: String::new(),
        };
        assert!(google_location_relevant(&[]));
        assert!(google_location_relevant(&[
            loc("europe-west1"),
            loc("us-central1")
        ]));
        assert!(!google_location_relevant(&[loc("europe-west1")]));
        assert!(google_location_relevant(&[loc("nam5")]));
    }
}
