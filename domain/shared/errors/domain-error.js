// A rule violation the caller can recognise by code.
export class DomainError extends Error {
  constructor(code, message) {
    super(message ?? code);
    this.name = 'DomainError';
    this.code = code;
  }
}
