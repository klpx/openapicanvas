import { createContext, useContext } from 'react'

export type EditDocFn = (
  mutator: (doc: Record<string, unknown>) => void,
) => void

export interface SpecEditingValue {
  enabled: boolean
  editDoc: EditDocFn
  /** All schema names in the document, for $ref pickers. */
  schemaNames: string[]
  /** True when a source editor exists (mounted spec). */
  canRevealSource: boolean
  /** Open the source editor at a schema definition. */
  revealInSource: (schemaName: string) => void
  /** Open the source editor at an operation (paths.<path>.<method>). */
  revealOperationInSource: (pathUrl: string, method: string) => void
}

const noop: EditDocFn = () => {}

const SpecEditingContext = createContext<SpecEditingValue>({
  enabled: false,
  editDoc: noop,
  schemaNames: [],
  canRevealSource: false,
  revealInSource: () => {},
  revealOperationInSource: () => {},
})

export const SpecEditingProvider = SpecEditingContext.Provider

export function useSpecEditing(): SpecEditingValue {
  return useContext(SpecEditingContext)
}
