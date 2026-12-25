// The expression language: parse, evaluate, identifier references and rename rewriting.
export { ExpressionError, FUNCTION_NAMES, RESERVED_NAMES, isValidParameterName, parameterNameRefusal, type ExprErrorCode, type Node } from './ast';
export { parseExpression } from './parse';
export { evaluate, evaluateQuantity, evaluateSource, type Env, type Quantity, type Value } from './evaluate';
export { identifierUses, referencedNames, renameIdentifiers, type IdentifierUse } from './references';
export { NO_SIZE_SCOPE, checkSize, closestName, examplesFor, nameCompletions, readsNames, scopeNames, sizeValue, type BrokenName, type SizeCheck, type SizeErrorCode, type SizeScope, type SizeUnit } from './sizes';
export { ANGLE, DIMENSIONLESS, LENGTH, OTHER_UNIT_KINDS, UNITS, dimEquals, dimensionKind, formatDimension, unitProblemText, type Dimension } from './units';
