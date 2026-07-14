// 선택된 기사들로 1분 영상 대본 생성

exports.handler = async function (event, context) {
  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
  };

  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'POST 요청만 지원합니다.' }) };
  }

  try {
    const apiKey = process.env.CLAUDE_API_KEY;
    const { articles } = JSON.parse(event.body || '{}');

    if (!Array.isArray(articles) || articles.length === 0) {
      return { statusCode: 400, headers, body: JSON.stringify({ error: '선택된 기사가 없습니다.' }) };
    }

    // 각 기사 본문 최대한 확보 (실패해도 제목만으로 진행)
    const articlesWithBody = await Promise.all(
      articles.map(async function (a) {
        const body = a.link ? await fetchArticleBodyText(a.link) : '';
        return Object.assign({}, a, { body: body });
      })
    );

    const script = await generateScriptWithClaude(articlesWithBody, apiKey);

    return { statusCode: 200, headers, body: JSON.stringify({ script: script }) };
  } catch (err) {
    return { statusCode: 500, headers, body: JSON.stringify({ error: err.message }) };
  }
};

async function fetchArticleBodyText(url) {
  try {
    const res = await fetch(url, { redirect: 'follow' });
    let html = await res.text();
    html = html.replace(/<script[\s\S]*?<\/script>/gi, '');
    html = html.replace(/<style[\s\S]*?<\/style>/gi, '');
    let text = html.replace(/<[^>]+>/g, ' ');
    text = text.replace(/&nbsp;|&amp;|&lt;|&gt;|&quot;/g, ' ');
    text = text.replace(/\s+/g, ' ').trim();
    return text.substring(0, 3000);
  } catch (e) {
    return '';
  }
}

async function generateScriptWithClaude(articlesForScript, apiKey) {
  const articlesBlock = articlesForScript
    .map(function (a, idx) {
      const bodyPart = a.body ? '\n본문 일부: ' + a.body : '\n(본문 확보 실패, 제목만으로 작성)';
      return idx + 1 + '. [' + a.source + '] ' + a.title + bodyPart;
    })
    .join('\n\n');

  const prompt =
    '너는 제약업계 소식을 전하는 인스타그램 릴스(짧은 영상) 대본 작가야.\n' +
    '아래 선택된 기사들로 1분 내외(약 280~320자) 분량의 나레이션 대본을 작성해줘.\n\n' +
    '구성:\n' +
    '- 오프닝: 시청자 시선을 끄는 한 문장\n' +
    '- 기사별로 정확히 3문장씩 요약. 뉴스 읽는 톤이 아니라 말하듯 자연스러운 구어체로.\n' +
    '- 기사와 기사 사이에 짧은 전환 멘트 한 마디\n' +
    '- 클로징: 팔로우/저장 유도 한 문장\n' +
    '- 전체 분량은 반드시 1분 내외로 맞출 것\n' +
    '- 결과는 실제 대본 텍스트만 출력 (제목, 설명, 따옴표 없이 바로 읽을 수 있는 형태)\n' +
    '- 각 기사 파트 앞에 [기사1], [기사2] 처럼 구분 표시\n\n' +
    '선택된 기사:\n' +
    articlesBlock;

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: 'claude-sonnet-4-6',
      max_tokens: 1200,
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
