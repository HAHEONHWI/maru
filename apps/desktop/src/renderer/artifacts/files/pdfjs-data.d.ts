declare module 'virtual:pdfjs-data' {
  const data: Record<string, Record<string, () => Promise<string>>>
  export default data
}
