// A relative path on purpose: tsup cannot bundle types through another package's "exports", and the
// published SDK must not import a package its users do not have.
export * from '../../event-protocol/src/core';
