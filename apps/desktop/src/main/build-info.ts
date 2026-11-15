declare const __MARU_BUILD__: string | undefined

/** The commit this app was built from, with `-dirty` for uncommitted changes; `dev` under tests. */
export const BUILD_COMMIT: string = typeof __MARU_BUILD__ === 'string' ? __MARU_BUILD__ : 'dev'
