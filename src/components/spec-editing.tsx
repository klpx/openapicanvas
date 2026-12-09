import { createContext, useContext } from 'react'

export type EditDocFn = (
  mutator: (doc: Record<string, unknown>) => void,
) => void

export interface SpecEditingValue {
  enabled: boolean
  editDoc: EditDocFn
  /** All schema names in the document, for $ref pickers. */
  schemaNames: string[]
}

const noop: EditDocFn = () => {}

const SpecEditingContext = createContext<SpecEditingValue>({
  enabled: false,
  editDoc: noop,
  schemaNames: [],
})

export const SpecEditingProvider = SpecEditingContext.Provider

export function useSpecEditing(): SpecEditingValue {
  return useContext(SpecEditingContext)
}
