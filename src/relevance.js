// Decides whether provider status text describes something that can affect
// users in the United States. The dashboard serves US sites, so regional
// problems elsewhere (a French resolver notice, a rerouted Cloudflare data
// center in India) are reported as notices instead of changing a service's
// status. Text that names no place is always treated as relevant.

const US_WORDS =
  /\b(united states|north america|alabama|alaska|arizona|arkansas|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new england|north carolina|north dakota|oklahoma|pennsylvania|rhode island|south carolina|south dakota|tennessee|utah|vermont|washington|west virginia|wisconsin|wyoming|americas|global|globally|worldwide|all (?:regions|locations|users|customers)|multi-?region|multiple regions|us-(?:east|west|central|gov)[\w-]*|virginia|ohio|oregon|california|n\. ?virginia|iowa|texas|chicago|dallas|ashburn|new york|boston|atlanta|miami|seattle|denver|phoenix|los angeles|san jose|san francisco|newark|detroit|portland|nashville|richmond|tallahassee|sacramento|albuquerque|kansas city|minneapolis|salt lake city|houston|philadelphia|charlotte|pittsburgh|columbus|las vegas)\b/i;

const FOREIGN =
  /\b(europe|european|eu|emea|uk|united kingdom|britain|england|london|manchester|dublin|ireland|france|french|paris|marseille|germany|german|frankfurt|berlin|munich|netherlands|amsterdam|belgium|brussels|spain|madrid|portugal|lisbon|italy|milan|rome|switzerland|zurich|austria|vienna|poland|warsaw|sweden|stockholm|norway|oslo|denmark|copenhagen|finland|helsinki|czech|prague|hungary|budapest|romania|bucharest|bulgaria|sofia|greece|athens|turkey|istanbul|ukraine|kyiv|russia|moscow|asia|asian|apac|asia pacific|japan|tokyo|osaka|china|chinese|beijing|shanghai|hong kong|taiwan|taipei|korea|seoul|singapore|malaysia|kuala lumpur|indonesia|jakarta|philippines|manila|thailand|bangkok|vietnam|india|indian|mumbai|delhi|chennai|bangalore|bengaluru|hyderabad|kolkata|pune|jaipur|agra|kochi|ludhiana|chandigarh|coimbatore|udaipur|ahmedabad|pakistan|karachi|bangladesh|dhaka|sri lanka|nepal|middle east|uae|dubai|abu dhabi|bahrain|qatar|doha|saudi|riyadh|jeddah|israel|tel aviv|iraq|baghdad|iran|kuwait|oman|jordan|africa|african|south africa|johannesburg|cape town|nigeria|lagos|kenya|nairobi|egypt|cairo|morocco|oceania|australia|australian|sydney|melbourne|brisbane|perth|canberra|new zealand|auckland|latin america|south america|caribbean|brazil|brazilian|são paulo|sao paulo|rio de janeiro|argentina|buenos aires|chile|santiago|arica|colombia|bogota|bogotá|peru|lima|ecuador|quito|mexico|mexican|guadalajara|queretaro|querétaro|monterrey|guatemala|honduras|el salvador|costa rica|panama|nicaragua|belize|jamaica|dominican republic|cuba|haiti|bahamas|trinidad|barbados|curaçao|curacao|aruba|paraguay|uruguay|bolivia|venezuela|canada|canadian|toronto|montreal|vancouver|calgary|(?:me|eu|ap|sa|ca|af|il|mx)-(?:central|south|north|east|west|southeast|northeast)-\d)\b/i;

// "US" must be upper case so that "contact us" is not read as a place.
// A trailing period ends a sentence ("…and the US."); only "U.S." style dots continue the code.
const US_CODE = /\b(?:US|USA|U\.S\.(?:A\.)?)(?!\w)(?!\.\w)/;
const US = { test: text => US_WORDS.test(text) || US_CODE.test(text) };

const clean = value =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();

/** True when the text names only places outside the United States. */
export function foreignOnly(...parts) {
  const text = clean(parts.filter(Boolean).join(' '));
  if (!text) return false;
  return FOREIGN.test(text) && !US.test(text);
}

/** Statuspage component relevance: its own name first, then its group. */
export function componentRelevant(component, groupName = '') {
  const name = clean(component?.name);
  if (US.test(name)) return true;
  if (FOREIGN.test(name)) return false;
  return !foreignOnly(groupName);
}

/** AWS region codes and names: us-*, us-gov-* and global events are relevant. */
export function awsRegionRelevant(region = '', name = '') {
  const code = clean(region).toLowerCase();
  if (code === 'global' || /^us-/.test(code)) return true;
  if (!code) return !foreignOnly(name);
  if (/^[a-z]{2}(-gov)?-[a-z]+-\d$/.test(code)) return false;
  return !foreignOnly(name || code);
}

/** Google Cloud location ids such as us-central1, europe-west1, global. */
export function googleLocationRelevant(locations = []) {
  if (!locations.length) return true;
  return locations.some(location => {
    const id = clean(location?.id || location).toLowerCase();
    const title = clean(location?.title);
    return (
      !id ||
      id === 'global' ||
      id === 'us' ||
      id === 'multi-region' ||
      /^us-/.test(id) ||
      /^nam\d/.test(id) ||
      US.test(title)
    );
  });
}
