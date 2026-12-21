import { BedrockProvider } from './bedrock.js';
import { extractJson } from './json.js';

/**
 * AI 파사드: 모드(bedrock | mock | auto) 전환, JSON 파싱/재시도, 호출 로깅.
 * 각 서비스는 결과 스키마가 같은 mock 함수를 함께 넘긴다 → 자격증명 없이도 전체 플로우가 동작.
 */
export class LLM {
  constructor(cfg, db) {
    this.cfg = cfg;
    this.db = db;
    this.requested = cfg.aiMode;
    this.provider = cfg.aiMode === 'mock' ? null : new BedrockProvider(cfg);
    this.available = cfg.aiMode === 'mock' ? false : cfg.aiMode === 'bedrock' ? true : null; // null = 미판정
    this.lastError = null;
  }

  /** 현재 실효 모드 */
  get mode() {
    if (this.requested === 'mock') return 'mock';
    if (this.requested === 'bedrock') return 'bedrock';
    return this.available === false ? 'mock' : this.available ? 'bedrock' : 'auto(미판정)';
  }

  status() {
    return {
      requested: this.requested,
      effective: this.mode,
      modelId: this.mode === 'mock' ? 'mock-template' : this.cfg.modelId,
      embedModelId: this.mode === 'mock' ? 'mock-hash-384' : this.cfg.embedModelId,
      region: this.cfg.region,
      lastError: this.lastError,
    };
  }

  /** auto 모드에서 Bedrock 오류 → 이후 mock으로 고정 */
  markUnavailable(err) {
    this.lastError = `${err.name || 'Error'}: ${err.message}`.slice(0, 300);
    if (this.requested === 'auto') {
      if (this.available !== false) console.warn(`[AI] Bedrock 사용 불가 → Mock 모드로 전환: ${this.lastError}`);
      this.available = false;
    }
  }

  useBedrock() {
    return this.requested === 'bedrock' || (this.requested === 'auto' && this.available !== false);
  }

  log(feature, mode, model, started, usage = {}, error = null) {
    try {
      this.db.prepare(`INSERT INTO ai_logs(feature, mode, model, latency_ms, input_tokens, output_tokens, error)
        VALUES (?,?,?,?,?,?,?)`).run(feature, mode, model, Date.now() - started,
        usage.inputTokens ?? null, usage.outputTokens ?? null, error);
    } catch { /* 로깅 실패는 무시 */ }
  }

  /**
   * JSON 결과를 생성한다.
   * @param {{feature:string, system:string, prompt:string, maxTokens?:number, temperature?:number, mock:()=>any, validate?:(o:any)=>boolean}} o
   * @returns {Promise<{data:any, mode:'bedrock'|'mock'}>}
   */
  async json(o) {
    const started = Date.now();
    if (this.useBedrock()) {
      let lastErr;
      let maxTokens = o.maxTokens ?? 1500;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const prompt = attempt === 0 ? o.prompt
            : `${o.prompt}\n\n주의: 직전 응답이 올바른 JSON이 아니었습니다. 설명 없이 JSON만 출력하고, 각 항목을 더 간결하게 쓰세요.`;
          const { text, usage, stopReason } = await this.provider.converse({
            system: o.system, prompt, maxTokens, temperature: o.temperature ?? 0.4,
          });
          // 출력 한도에서 잘린 경우: 재시도 시 토큰 예산을 늘린다 (한국어는 토큰 소모가 큼)
          if (stopReason === 'max_tokens') maxTokens = Math.min(8000, Math.round(maxTokens * 1.8));
          const data = extractJson(text);
          if (o.validate && !o.validate(data)) throw new SyntaxError('스키마 검증 실패');
          if (this.requested === 'auto') this.available = true;
          this.log(o.feature, 'bedrock', this.cfg.modelId, started, usage);
          return { data, mode: 'bedrock' };
        } catch (err) {
          lastErr = err;
          if (!(err instanceof SyntaxError) && !/JSON/.test(err.message)) break; // 서비스 오류 → 재시도 안 함
        }
      }
      this.log(o.feature, 'bedrock', this.cfg.modelId, started, {}, String(lastErr?.message).slice(0, 300));
      if (this.requested === 'bedrock') throw lastErr;
      if (!(lastErr instanceof SyntaxError) && !/JSON/.test(lastErr.message)) this.markUnavailable(lastErr);
    }
    const data = await o.mock();
    this.log(o.feature, 'mock', 'mock-template', started);
    return { data, mode: 'mock' };
  }
}

export const SYSTEM_COACH = `당신은 한국 IT 업계 채용에 정통한 시니어 커리어 코치이자 기술 면접관입니다.
- 한국어로 답하고, 구체적이고 실행 가능한 조언을 합니다.
- 제공된 근거(이력서·공고·지식베이스)에 없는 경력이나 수치를 지어내지 않습니다. 필요한 경우 "[직접 입력: ...]" 자리표시를 씁니다.
- 요청한 JSON 스키마만 출력합니다(설명 문장, 코드펜스 금지).`;
