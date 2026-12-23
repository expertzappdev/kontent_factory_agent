// The days and times a lead can choose from in the chat, in their own time zone.
const zones = (list, area = '') => list.map((city) => `${area}${city}`);
/** The time zones behind a phone number's country code. A country that is not here gets the posting page, where the browser knows the time. */
const COUNTRIES = {
    1: [...zones(['New_York', 'Chicago', 'Denver', 'Phoenix', 'Los_Angeles', 'Anchorage', 'Halifax', 'St_Johns'], 'America/'), 'Pacific/Honolulu'],
    20: ['Africa/Cairo'], 27: ['Africa/Johannesburg'], 212: ['Africa/Casablanca'], 230: ['Indian/Mauritius'], 233: ['Africa/Accra'], 234: ['Africa/Lagos'], 251: ['Africa/Addis_Ababa'], 254: ['Africa/Nairobi'], 255: ['Africa/Dar_es_Salaam'], 256: ['Africa/Kampala'],
    30: ['Europe/Athens'], 31: ['Europe/Amsterdam'], 32: ['Europe/Brussels'], 33: ['Europe/Paris'], 34: ['Europe/Madrid', 'Atlantic/Canary'], 39: ['Europe/Rome'], 40: ['Europe/Bucharest'], 41: ['Europe/Zurich'], 43: ['Europe/Vienna'], 44: ['Europe/London'],
    45: ['Europe/Copenhagen'], 46: ['Europe/Stockholm'], 47: ['Europe/Oslo'], 48: ['Europe/Warsaw'], 49: ['Europe/Berlin'], 351: ['Europe/Lisbon', 'Atlantic/Azores'], 353: ['Europe/Dublin'], 358: ['Europe/Helsinki'], 420: ['Europe/Prague'],
    52: zones(['Mexico_City', 'Cancun', 'Hermosillo', 'Tijuana'], 'America/'), 54: ['America/Argentina/Buenos_Aires'], 55: zones(['Sao_Paulo', 'Manaus', 'Rio_Branco'], 'America/'), 57: ['America/Bogota'], 51: ['America/Lima'],
    60: ['Asia/Kuala_Lumpur'], 61: zones(['Sydney', 'Brisbane', 'Adelaide', 'Darwin', 'Perth'], 'Australia/'), 62: zones(['Jakarta', 'Makassar', 'Jayapura'], 'Asia/'), 63: ['Asia/Manila'], 64: ['Pacific/Auckland'], 65: ['Asia/Singapore'], 66: ['Asia/Bangkok'],
    81: ['Asia/Tokyo'], 82: ['Asia/Seoul'], 84: ['Asia/Ho_Chi_Minh'], 86: ['Asia/Shanghai'], 852: ['Asia/Hong_Kong'], 886: ['Asia/Taipei'],
    90: ['Europe/Istanbul'], 91: ['Asia/Kolkata'], 92: ['Asia/Karachi'], 94: ['Asia/Colombo'], 95: ['Asia/Yangon'], 880: ['Asia/Dhaka'], 960: ['Indian/Maldives'], 975: ['Asia/Thimphu'], 977: ['Asia/Kathmandu'],
    961: ['Asia/Beirut'], 962: ['Asia/Amman'], 965: ['Asia/Kuwait'], 966: ['Asia/Riyadh'], 968: ['Asia/Muscat'], 971: ['Asia/Dubai'], 972: ['Asia/Jerusalem'], 973: ['Asia/Bahrain'], 974: ['Asia/Qatar'],
};
/** No country code starts with another one, so at most one of these fits. */
export const zonesOf = (waId) => COUNTRIES[[1, 2, 3].map((length) => waId.slice(0, length)).find((code) => COUNTRIES[code])] || [];

const HOURS = [8, 9, 10, 11, 13, 15, 17, 18, 20, 21]; // As many as a WhatsApp list can show.
const READING_MS = 5 * 60_000; // A time must still be ahead when the lead has read the list.

const format = (time, zone, options) => new Intl.DateTimeFormat('en-US', { timeZone: zone, ...options }).format(time).replace(/\s/g, ' ');
export const zoneName = (zone) => new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longGeneric' }).formatToParts().find(({ type }) => type === 'timeZoneName').value;
export const clock = (time, zone) => format(time, zone, { hour: 'numeric', minute: '2-digit' });
export const dayName = (time, zone) => format(time, zone, { weekday: 'short', day: 'numeric', month: 'short' });
/** "Thu, Dec 24, 10:00 AM". Without a known zone the time is in UTC and says so. */
export const when = (time, zone = 'UTC') => `${dayName(time, zone)}, ${clock(time, zone)}${zone === 'UTC' ? ' UTC' : ''}`;

/** What the clock on the wall shows there, "2026-12-24 10:00:00". */
const wall = (time, zone) => new Intl.DateTimeFormat('sv-SE', { timeZone: zone, dateStyle: 'short', timeStyle: 'medium' }).format(time);
const offset = (time, zone) => Date.parse(`${wall(time, zone).replace(' ', 'T')}Z`) - time;
/** The moment when the clock there shows this hour. */
function atHour(day, hour, zone) {
    const utc = Date.parse(`${day}T${String(hour).padStart(2, '0')}:00:00Z`);
    // The second look is for days on which the clocks change.
    return utc - offset(utc - offset(utc, zone), zone);
}

/** The times left on one day ("2026-12-24"), each as a moment. */
export const timesOn = (day, zone, now, until) => HOURS.map((hour) => atHour(day, hour, zone)).filter((time) => time > now + READING_MS && time < until);

/** The days with a time left before the trial ends, today first. At most 8. */
export function daysLeft(zone, now, until) {
    const today = Date.parse(wall(now, zone).slice(0, 10));
    const days = Array.from({ length: 8 }, (_, index) => new Date(today + index * 86_400_000).toISOString().slice(0, 10));
    return days.map((day, index) => ({ day, name: ['Today', 'Tomorrow'][index], times: timesOn(day, zone, now, until) })).filter(({ times }) => times.length);
}
