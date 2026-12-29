export type CompletionRuntimeConfig = {
  defaultUserIdFilter?: string
}

type RuntimeConfigWindow = Window & {
  __COMPLETION_RUNTIME_CONFIG__?: CompletionRuntimeConfig
}

/** Read the deployment display default injected into index.html on page load. */
export const readDefaultUserIdFilter = (): string | undefined => {
  const value = (window as RuntimeConfigWindow).__COMPLETION_RUNTIME_CONFIG__?.defaultUserIdFilter
  return typeof value === 'string' && value !== '' ? value : undefined
}
