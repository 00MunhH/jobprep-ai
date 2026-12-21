// 기술 스킬 사전: 정규화(canonical) 이름 → 별칭 정규식
// 규칙 기반 매칭(추천 점수, 갭 분석)과 Mock 파서에서 공통으로 사용한다.
const DICT = {
  'Java': ['java(?!script)', '자바(?!스크립트)'],
  'Kotlin': ['kotlin', '코틀린'],
  'Python': ['python', '파이썬'],
  'JavaScript': ['javascript', '자바스크립트', '\\bjs\\b'],
  'TypeScript': ['typescript', '타입스크립트', '\\bts\\b'],
  'Go': ['golang', '\\bGo\\b'],
  'C++': ['c\\+\\+', 'cpp'],
  'C#': ['c#', '\\.net\\b', 'dotnet'],
  'Rust': ['\\brust\\b'],
  'SQL': ['\\bsql\\b'],
  'Spring Boot': ['spring\\s?boot', '스프링\\s?부트'],
  'Spring': ['\\bspring\\b(?!\\s?boot)', '스프링(?!\\s?부트)'],
  'JPA': ['\\bjpa\\b', 'hibernate', 'querydsl'],
  'Node.js': ['node\\.?js'],
  'NestJS': ['nest\\.?js'],
  'Express': ['express'],
  'Django': ['django', '장고'],
  'FastAPI': ['fastapi'],
  'Flask': ['flask'],
  'React': ['react(?!\\s?native)', '리액트'],
  'React Native': ['react\\s?native'],
  'Next.js': ['next\\.?js'],
  'Vue.js': ['vue(\\.js)?', '뷰\\.?js'],
  'HTML/CSS': ['\\bhtml', '\\bcss\\b'],
  'Flutter': ['flutter', '플러터'],
  'Swift': ['\\bswift\\b'],
  'Android': ['android', '안드로이드'],
  'MySQL': ['mysql'],
  'PostgreSQL': ['postgres(ql)?'],
  'Oracle': ['\\boracle\\b'],
  'MongoDB': ['mongo(db)?'],
  'Redis': ['redis'],
  'Elasticsearch': ['elastic\\s?search', '\\belk\\b', 'opensearch'],
  'Kafka': ['kafka', '카프카'],
  'RabbitMQ': ['rabbitmq'],
  'Docker': ['docker', '도커'],
  'Kubernetes': ['kubernetes', '\\bk8s\\b', '쿠버네티스', '\\beks\\b', '\\baks\\b', '\\bgke\\b'],
  'Helm': ['\\bhelm\\b'],
  'Ansible': ['ansible'],
  'Datadog': ['datadog'],
  'AWS': ['\\baws\\b', 'amazon web services', '\\bec2\\b', '\\bs3\\b', '\\brds\\b', 'lambda'],
  'GCP': ['\\bgcp\\b', 'google cloud'],
  'Azure': ['\\bazure\\b'],
  'Terraform': ['terraform', '테라폼'],
  'CI/CD': ['ci\\s?/\\s?cd', 'github actions', 'jenkins', 'gitlab ci', 'argo\\s?cd'],
  'Linux': ['linux', '리눅스'],
  'Git': ['\\bgit\\b', 'github', 'gitlab'],
  'REST API': ['rest(ful)?\\s?api', '\\brest\\b'],
  'GraphQL': ['graphql'],
  'gRPC': ['grpc'],
  'MSA': ['\\bmsa\\b', '마이크로\\s?서비스', 'microservice'],
  'Spark': ['\\bspark\\b', '스파크'],
  'Airflow': ['airflow'],
  'Hadoop': ['hadoop'],
  'Pandas': ['pandas'],
  'PyTorch': ['pytorch', '파이토치'],
  'TensorFlow': ['tensorflow'],
  'scikit-learn': ['scikit-?learn', 'sklearn'],
  'LLM': ['\\bllm\\b', '대규모\\s?언어\\s?모델', 'gpt', 'claude'],
  'RAG': ['\\brag\\b', '검색\\s?증강'],
  'LangChain': ['langchain'],
  'MLOps': ['mlops'],
  'Prometheus': ['prometheus'],
  'Grafana': ['grafana'],
  'JUnit': ['junit'],
  'Testing': ['테스트 코드', '단위 테스트', 'unit test', 'tdd', 'jest', 'pytest'],
  'Figma': ['figma', '피그마'],
};

const COMPILED = Object.entries(DICT).map(([name, pats]) => [
  name,
  pats.map((p) => new RegExp(p, p.includes('Go\\b') ? '' : 'i')),
]);

export const ALL_SKILLS = Object.keys(DICT);

/** 텍스트에서 스킬(정규화 이름) 추출 */
export function extractSkills(text = '') {
  const found = [];
  for (const [name, regs] of COMPILED) {
    if (regs.some((r) => r.test(text))) found.push(name);
  }
  return found;
}

/** 임의의 스킬 문자열을 정규화 이름으로 */
export function normalizeSkill(s) {
  const hit = extractSkills(s);
  return hit[0] || String(s).trim();
}

export function normalizeSkills(list = []) {
  return [...new Set(list.flatMap((s) => {
    const hits = extractSkills(String(s));
    return hits.length ? hits : [String(s).trim()];
  }).filter(Boolean))];
}

/** 이력서 스킬 vs 공고 요구 스킬 매칭 */
export function matchSkills(have = [], need = [], preferred = []) {
  const H = new Set(normalizeSkills(have));
  const N = normalizeSkills(need);
  const P = normalizeSkills(preferred).filter((s) => !N.includes(s));
  const matched = N.filter((s) => H.has(s));
  const missing = N.filter((s) => !H.has(s));
  const prefMatched = P.filter((s) => H.has(s));
  const base = N.length ? matched.length / N.length : 0.5;
  const bonus = P.length ? 0.15 * (prefMatched.length / P.length) : 0;
  return { matched, missing, prefMatched, score: Math.min(1, base * 0.85 + bonus) };
}
