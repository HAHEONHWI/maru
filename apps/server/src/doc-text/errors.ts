export class DocTextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DocTextError";
  }
}
