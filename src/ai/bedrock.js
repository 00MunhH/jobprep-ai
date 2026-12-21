import {
  BedrockRuntimeClient,
  ConverseCommand,
  InvokeModelCommand,
} from '@aws-sdk/client-bedrock-runtime';

/** Amazon Bedrock 래퍼: Converse(텍스트 생성) + Titan 임베딩 */
export class BedrockProvider {
  constructor(cfg) {
    this.cfg = cfg;
    this.client = new BedrockRuntimeClient({
      region: cfg.region,
      maxAttempts: 4,
      retryMode: 'adaptive',
    });
  }

  /** @returns {{text:string, usage:{inputTokens:number, outputTokens:number}}} */
  async converse({ system, prompt, maxTokens = 1500, temperature = 0.4 }) {
    const res = await this.client.send(new ConverseCommand({
      modelId: this.cfg.modelId,
      system: system ? [{ text: system }] : undefined,
      messages: [{ role: 'user', content: [{ text: prompt }] }],
      // maxTokens는 반드시 명시 (미지정 시 모델 최대치만큼 쿼터 예약)
      inferenceConfig: { maxTokens, temperature },
    }));
    const text = (res.output?.message?.content || []).map((c) => c.text || '').join('');
    return { text, usage: res.usage || {}, stopReason: res.stopReason };
  }

  async embed(text) {
    const res = await this.client.send(new InvokeModelCommand({
      modelId: this.cfg.embedModelId,
      contentType: 'application/json',
      accept: 'application/json',
      body: JSON.stringify({
        inputText: text.slice(0, 8000),
        dimensions: this.cfg.embedDim,
        normalize: true,
      }),
    }));
    const body = JSON.parse(new TextDecoder().decode(res.body));
    return body.embedding;
  }
}
