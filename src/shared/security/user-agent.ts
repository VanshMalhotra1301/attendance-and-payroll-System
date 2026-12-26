export interface ParsedUserAgent {
  readonly browserName: string;
  readonly deviceLabel: string;
}

export function parseUserAgentSummary(userAgent: string | null | undefined): ParsedUserAgent {
  const raw = userAgent?.trim() ?? '';
  if (!raw) {
    return {
      browserName: 'API / CLI Client',
      deviceLabel: 'Unknown Device',
    };
  }

  let browserName = 'Unknown Browser';
  if (/Edg\//i.test(raw)) browserName = 'Microsoft Edge';
  else if (/OPR\/|Opera/i.test(raw)) browserName = 'Opera';
  else if (/Chrome\//i.test(raw) && !/Edg\//i.test(raw)) browserName = 'Google Chrome';
  else if (/Firefox\//i.test(raw)) browserName = 'Mozilla Firefox';
  else if (/Safari\//i.test(raw) && !/Chrome\//i.test(raw)) browserName = 'Apple Safari';
  else if (/Playwright|Headless|curl|node|vitest/i.test(raw)) browserName = raw.slice(0, 48);

  let osLabel = 'Desktop';
  if (/Windows NT/i.test(raw)) osLabel = 'Windows';
  else if (/Android/i.test(raw)) osLabel = 'Android Mobile';
  else if (/iPhone|iPad|iOS/i.test(raw)) osLabel = 'Apple iOS';
  else if (/Mac OS X|Macintosh/i.test(raw)) osLabel = 'macOS';
  else if (/Linux/i.test(raw)) osLabel = 'Linux';

  return {
    browserName,
    deviceLabel: `${osLabel} · ${browserName}`,
  };
}
