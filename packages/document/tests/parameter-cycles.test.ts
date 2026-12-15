import { describe, expect, it } from 'vitest';
import { parameterCycle } from '../src/params/parameters';
import { addParameter, setParameterExpr } from '../src/edit/commands';
import { sampleDocument, setParamExpr } from '../src/testing/fixtures';
import { EditError } from '../src/core/diagnostics';

describe('parameter cycles', () => {
  it('a parameter that reads itself through another is refused, and the message gives the path', () => {
    // b = width * 2. Making width read b closes the loop: width depends on b, which depends on width.
    const doc = setParamExpr(sampleDocument(), 'width', '40 mm');
    const withB = addParameter(doc, { id: 'pb', name: 'b', kind: 'length', expr: 'width * 2', scope: { kind: 'global' } });
    const widthId = withB.parameters.find((p) => p.name === 'width')!.id;
    let refused: EditError | null = null;
    try {
      setParameterExpr(withB, widthId, 'b + 1 mm');
    } catch (err) {
      refused = err as EditError;
    }
    expect(refused).toBeInstanceOf(EditError);
    expect(refused!.code).toBe('PARAMETER_CYCLE');
    expect(refused!.message).toBe('width depends on b, which depends on width');
    // The refused edit did not change the document: the function returns a new one only on success.
    expect(withB.parameters.find((p) => p.name === 'width')!.expr).toBe('40 mm');
  });

  it('a self-reference is refused as a dependency on itself', () => {
    const doc = sampleDocument();
    const id = doc.parameters.find((p) => p.name === 'depth')!.id;
    expect(() => setParameterExpr(doc, id, 'depth + 1 mm')).toThrow('depends on itself');
    try {
      setParameterExpr(doc, id, 'depth + 1 mm');
    } catch (err) {
      expect((err as EditError).code).toBe('PARAMETER_CYCLE');
    }
  });

  it('a chain of three is shown in order', () => {
    const doc = {
      ...sampleDocument(),
      parameters: [
        { id: 'a', name: 'a', kind: 'length' as const, expr: 'b', scope: { kind: 'global' as const } },
        { id: 'b', name: 'b', kind: 'length' as const, expr: 'c', scope: { kind: 'global' as const } },
        { id: 'c', name: 'c', kind: 'length' as const, expr: '1 mm', scope: { kind: 'global' as const } },
      ],
    };
    expect(parameterCycle(doc)).toBeNull();
    expect(() => setParameterExpr(doc, 'c', 'a * 2')).toThrow('a depends on b, which depends on c, which depends on a');
  });

  it('acyclic chains and functions are not cycles', () => {
    const doc = {
      ...sampleDocument(),
      parameters: [
        { id: 'a', name: 'a', kind: 'length' as const, expr: 'sqrt(b) * 1 mm', scope: { kind: 'global' as const } },
        { id: 'b', name: 'b', kind: 'dimensionless' as const, expr: '4', scope: { kind: 'global' as const } },
      ],
    };
    expect(parameterCycle(doc)).toBeNull();
  });
});
