// Bedrock 연결 확인: Converse 1회 + Titan 임베딩 1회
import { loadConfig } from '../src/config.js';
import { BedrockProvider } from '../src/ai/bedrock.js';

const cfg = loadConfig();
const p = new BedrockProvider(cfg);
console.log(`리전: ${cfg.region}\n모델: ${cfg.modelId}\n임베딩: ${cfg.embedModelId}`);
try {
  const t = Date.now();
  const r = await p.converse({ prompt: '한 문장으로 자기소개 해줘.', maxTokens: 100 });
  console.log(`✔ Converse OK (${Date.now() - t}ms):`, r.text.trim(), r.usage);
} catch (e) {
  console.error(`✖ Converse 실패: ${e.name}: ${e.message}`);
  console.error('  → 자격증명(aws configure / AWS_PROFILE), 모델 액세스, BEDROCK_MODEL_ID(추론 프로파일) 를 확인하세요.');
  console.error('  → aws bedrock list-inference-profiles --region ' + cfg.region);
}
try {
  const v = await p.embed('백엔드 개발자');
  console.log(`✔ Embedding OK: ${v.length}차원`);
} catch (e) {
  console.error(`✖ Embedding 실패: ${e.name}: ${e.message}`);
}
