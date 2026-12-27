// Sends over HTTPS through Brevo, because some hosts block the usual SMTP ports.
export async function sendAuthorityAlert(report) {
  const { BREVO_API_KEY, MAIL_FROM, AUTHORITY_EMAIL, CLIENT_URL = '' } = process.env;
  if (!BREVO_API_KEY || !MAIL_FROM || !AUTHORITY_EMAIL) throw Object.assign(new Error('Email alerts are not configured.'), { status: 503 });
  const site = CLIENT_URL.split(',')[0].trim().replace(/\/$/, '');
  const [lng, lat] = report.location.coordinates;
  const lines = [
    `A civic issue reported on CityLens needs attention.`,
    '',
    `Reference: ${report.referenceId}`,
    `Title: ${report.title}`,
    `Category: ${report.category}`,
    `Severity: ${report.severity?.score}/100 (${report.severity?.level})`,
    `Community confirmations: ${report.supporters || 0}`,
    `Address: ${report.location.address}, ${report.location.locality}`,
    `Map: https://www.google.com/maps?q=${lat},${lng}`,
    ...(site.startsWith('http') ? [`Report page: ${site}/issues/${report.referenceId}`] : []),
    ...report.photos.map((photo) => `Photo: ${photo.url}`),
    '',
    `Description: ${report.description}`
  ];
  const response = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'api-key': BREVO_API_KEY },
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify({
      sender: { name: 'CityLens', email: MAIL_FROM },
      to: [{ email: AUTHORITY_EMAIL }],
      subject: `[CityLens ${report.referenceId}] ${report.title}`,
      textContent: lines.join('\n')
    })
  });
  if (!response.ok) {
    console.error('Brevo error:', response.status, (await response.text()).slice(0, 300));
    throw Object.assign(new Error('The email could not be sent. Check the server logs.'), { status: 502 });
  }
}
