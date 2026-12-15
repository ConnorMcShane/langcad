// The expression language: parse, evaluate, identifier references and rename rewriting.
export { ExpressionError, FUNCTION_NAMES, RESERVED_NAMES, isValidParameterName, parameterNameRefusal, type ExprErrorCode, type Node } from './ast';
export { parseExpression } from './parse';
export { evaluate, evaluateQuantity, evaluateSource, type Env, type Quantity, type Value } from './evaluate';
export { identifierUses, referencedNames, renameIdentifiers, type IdentifierUse } from './references';
export { ANGLE, DIMENSIONLESS, LENGTH, OTHER_UNIT_KINDS, UNITS, dimEquals, dimensionKind, formatDimension, unitProblemText, type Dimension } from './units';
