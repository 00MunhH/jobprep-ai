/** LLM 전송 전 연락처 등 개인정보 마스킹 (NFR-5) */
export function maskPII(text = '') {
  return text
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[이메일]')
    .replace(/(\+82[-\s]?)?0\d{1,2}[-\s.]?\d{3,4}[-\s.]?\d{4}/g, '[전화번호]')
    .replace(/\d{6}[-\s]?[1-4]\d{6}/g, '[주민번호]');
}
