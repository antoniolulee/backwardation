const easternDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York' });

export function newYorkDate(now) {
  return easternDate.format(now);
}
