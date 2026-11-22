declare const __MARU_BUILD__: string | undefined

export const BUILD_COMMIT: string = typeof __MARU_BUILD__ === 'string' ? __MARU_BUILD__ : 'dev'
