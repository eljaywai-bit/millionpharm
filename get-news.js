// 뉴스 수집 + 중요도 랭킹 (구글 뉴스 RSS + Claude API)

const NEWS_SOURCES = [
  { name: '약업신문', domain: 'yakup.com' },
  { name: '데일리팜', domain: 'dailypharm.com' },
  { name: '메디파나', domain: 'medipana.com' },
  { name: '히트뉴스', domain: 'hitnews.co.kr' },
];
const MAX_PER_SOURCE = 10;

exports.handler = async function (event, context) {
  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
  };

  try {
    let allArticles = [];
    for (const source of NEWS_SOURCES) {
      const articles = await fetchGoogleNewsRss(source.domain, source.name);
      allArticles = allArticles.concat(articles);
    }

    if (allArticles.length === 0) {
      return { statusCode: 200, headers, body: JSON.stringify({ articles: [] }) };
    }

    const rankedOrder = await rankArticlesWithClaude(allArticles);
    const ranked = rankedOrder.map(function (origIndex, i) {
      return Object.assign({}, allArticles[origIndex], { rank: i + 1, isTop3: i < 3 });
    });

    return { statusCode: 200, headers, body: JSON.stringify({ articles: ranked }) };
  } catch (err) {
    return { statusCode: 500, headers, body: JSON.stringify({ error: err.message }) };
  }
};

async function fetchGoogleNewsRss(domain, sourceName) {
  const url =
    'https://news.google.com/rss/search?q=site:' + domain + '%20when:1d&hl=ko&gl=KR&ceid=KR:ko';
  try {
    const res = await fetch(url);
    const xml = await res.text();
    const chunks = xml.split('<item>').slice(1);
    const articles = [];
    for (const chunk of chunks.slice(0, MAX_PER_SOURCE)) {
      const title = extractTag(chunk, 'title');
      const link = extractTag(chunk, 'link');
      if (title && link) {
        articles.push({ source: sourceName, title: cleanTitle(title, sourceName), link: link.trim() });
      }
    }
    return articles;
  } catch (e) {
    return [];
  }
}

function extractTag(str, tag) {
  const match = str.match(new RegExp('<' + tag + '>([\\s\\S]*?)<\\/' + tag + '>'));
  if (!match) return '';
  return match[1].replace('<![CDATA[', '').replace(']]>', '').trim();
}

function cleanTitle(title, sourceName) {
  return title.replace(new RegExp('\\s*-\\s*' + sourceName + '\\s*$'), '').trim();
}

async function rankArticlesWithClaude(articles) {
  const apiKey = process.env.CLAUDE_API_KEY;
  const listText = articles
    .map(function (a, idx) {
      return idx + ': [' + a.source + '] ' + a.title;
    })
    .join('\n');

  const prompt =
    '너는 제약 유통업체(요율표를 관리하며 약 50~60개 약국/도매 거래처에 배포하는 회사) 팀장을 돕는 비서야.\n' +
    '아래 기사 제목 목록을 이 회사 업무 관점에서 중요한 순서대로 정렬해줘.\n' +
    '우선순위 기준: 약가/요율 변경, 보험 급여 정책, 제약사 인수합병/공급중단, 신약 허가/출시, 유통 관련 규제 변화.\n' +
    '단순 사고/부고/광고/건강상식 기사는 맨 뒤로.\n\n' +
    listText +
    '\n\n반드시 아래 형식의 JSON 배열만 출력해. 다른 텍스트, 설명, 코드블록 표시(```) 없이 순수 JSON만:\n' +
    '[정렬된 index 숫자들, 예: 3, 0, 5, 1, 2, 4]';

  const text = await callClaude(prompt, apiKey, 500);
  try {
    const cleaned = text.replace(/```json|```/g, '').trim();
    const order = JSON.parse(cleaned);
    if (Array.isArray(order) && order.length === articles.length) return order;
  } catch (e) {
    // 파싱 실패시 원래 순서 사용
  }
  return articles.map(function (_, i) {
    return i;
  });
}

async function callClaude(prompt, apiKey, maxTokens) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: 'claude-sonnet-4-6',
      max_tokens: maxTokens,
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  const data = await res.json();
  if (data.error) throw new Error('Claude API 오류: ' + data.error.message);
  const block = data.content.find(function (b) {
    return b.type === 'text';
  });
  return block ? block.text : '';
}
