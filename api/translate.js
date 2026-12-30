// Vercel Serverless Function: fetch the official Korean translation (국역)
// for one Annals article from the National Institute of Korean History
// (sillok.history.go.kr) on demand. Nothing is stored; the translation is
// shown with attribution and a link back to the source article.

export const config = {
  maxDuration: 30,
};

const ID_RE = /^[a-z]{3}_\d{8}_\d{3}$/;

function decodeEntities(s) {
  return s
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&');
}

function htmlToLines(html) {
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return decodeEntities(text)
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

function parseTranslation(html) {
  const lines = htmlToLines(html);
  const start = lines.indexOf('국역');
  if (start === -1) return null;
  let end = lines.indexOf('원문', start + 1);
  if (end === -1) end = lines.length;
  const section = lines.slice(start + 1, end);

  const body = [];
  const notes = [];
  let copyright = '';
  for (const line of section) {
    if (line.startsWith('ⓒ')) {
      copyright = line;
    } else if (/^\[註/.test(line) || /^- \[註/.test(line)) {
      notes.push(line.replace(/^- /, ''));
    } else if (line.startsWith('- 【') || line.startsWith('【태백산사고본】')) {
      // source / classification metadata lines: skip
    } else {
      body.push(line);
    }
  }
  if (body.length === 0) return null;
  return { body, notes, copyright };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const id = (req.query && req.query.id) || '';
  if (!ID_RE.test(id)) {
    return res.status(400).json({ error: 'Invalid article id' });
  }

  const sourceUrl = `https://sillok.history.go.kr/id/${id}`;
  try {
    const response = await fetch(sourceUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; sillok.tsar.kr translation viewer)' },
    });
    if (!response.ok) {
      return res.status(502).json({ error: `국사편찬위원회 페이지 응답 오류 (HTTP ${response.status})`, source_url: sourceUrl });
    }
    const buf = await response.arrayBuffer();
    const ct = response.headers.get('content-type') || '';
    const charset = (ct.match(/charset=([\w-]+)/i) || [])[1];
    let html = new TextDecoder(charset || 'utf-8').decode(buf);
    let parsed = parseTranslation(html);
    if (!parsed && !/euc-kr/i.test(charset || '')) {
      // sillok.history.go.kr serves EUC-KR without always declaring it
      html = new TextDecoder('euc-kr').decode(buf);
      parsed = parseTranslation(html);
    }
    if (!parsed) {
      if (req.query.debug === '1') {
        return res.status(200).json({ debug: true, status: response.status, content_type: ct, html_len: html.length, head: html.slice(0, 500), lines: htmlToLines(html).filter(l => l.includes('국역') || l.includes('원문') || l.includes('훈민')).slice(0, 20), total_lines: htmlToLines(html).length });
      }
      return res.status(404).json({ error: '이 기사는 국역이 제공되지 않습니다.', source_url: sourceUrl });
    }
    res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=604800');
    return res.status(200).json({
      article_id: id,
      translation: parsed.body,
      notes: parsed.notes,
      copyright: parsed.copyright,
      source: '국사편찬위원회 조선왕조실록',
      source_url: sourceUrl,
    });
  } catch (error) {
    return res.status(502).json({ error: `국역 불러오기 실패: ${error.message}`, source_url: sourceUrl });
  }
}
