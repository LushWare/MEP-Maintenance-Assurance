import { approvalProblems, isEditable, knowledgeDigest, submissionProblems, type SourceState } from '../src/knowledge/governance';

const item = {
  knowledgeKey: 'AHU.FM.FILTER_LOADING', version: 1, category: 'FAILURE', kind: null, title: 'Filter loading', summary: 'Rising DP', body: null,
  equipmentTypeKeys: ['AHU'], componentTypes: ['FILTER_BANK'], parameterKeys: ['ahu.final_filter.dp', 'ahu.prefilter.dp'], manufacturer: null, modelPattern: null,
};
const approved: SourceState = { referenceKey: 'OEM.X', referenceStatus: 'APPROVED', documentVersionNo: 2, documentVersionStatus: 'APPROVED' };

describe('knowledge governance', () => {
  it('only drafts and rejected items are editable', () => {
    expect(['DRAFT', 'REJECTED'].every((s) => isEditable(s as never))).toBe(true);
    expect(['IN_REVIEW', 'APPROVED', 'SUPERSEDED', 'RETIRED'].some((s) => isEditable(s as never))).toBe(false);
  });

  it('submission needs a summary and a usable source', () => {
    expect(submissionProblems({ status: 'DRAFT', summary: 'x' }, [approved])).toEqual([]);
    expect(submissionProblems({ status: 'DRAFT', summary: ' ' }, [])).toEqual(['A summary is required', expect.stringMatching(/at least one source/)]);
    expect(submissionProblems({ status: 'DRAFT', summary: 'x' }, [{ ...approved, referenceStatus: 'RETIRED' }])).toEqual(['Source OEM.X is archived']);
    expect(submissionProblems({ status: 'APPROVED', summary: 'x' }, [approved])[0]).toMatch(/only a draft or rejected item/);
  });

  it('approval needs four eyes and approved sources', () => {
    const inReview = { status: 'IN_REVIEW' as const, createdBy: 'eng-a', submittedBy: 'eng-a' };
    expect(approvalProblems(inReview, [approved], 'eng-b')).toEqual([]);
    expect(approvalProblems(inReview, [approved], 'eng-a')).toEqual(['You wrote this item: another engineer must approve it']);
    expect(approvalProblems({ ...inReview, submittedBy: 'eng-c' }, [approved], 'eng-c')).toEqual(['You submitted this item: another engineer must approve it']);
    expect(approvalProblems(inReview, [{ ...approved, referenceStatus: 'IN_REVIEW' }], 'eng-b')).toEqual(['Source OEM.X is not approved (under review)']);
    expect(approvalProblems(inReview, [{ ...approved, documentVersionStatus: 'DRAFT' }], 'eng-b')).toEqual(['Source OEM.X version 2 has not been approved']);
    expect(approvalProblems(inReview, [{ ...approved, documentVersionStatus: 'SUPERSEDED' }], 'eng-b')).toEqual([]);
    expect(approvalProblems(inReview, [], 'eng-b')).toEqual(['The item cites no source']);
    expect(approvalProblems({ ...inReview, status: 'DRAFT' }, [approved], 'eng-b')[0]).toMatch(/not under review/);
  });

  it('the digest covers content, sources and links, independent of order', () => {
    const s1 = { referenceId: 'r1', documentVersionId: 'v1', locator: 'p. 4', excerpt: null };
    const s2 = { referenceId: 'r2', documentVersionId: null, locator: null, excerpt: 'quote' };
    const l1 = { fromType: 'COMPONENT', fromKey: 'FILTER_BANK', relation: 'HAS_FAILURE_MODE', toType: 'FAILURE_MODE', toKey: 'AHU.FM.FILTER_LOADING', note: null };
    const d = knowledgeDigest(item, [s1, s2], [l1]);
    expect(d).toMatch(/^[0-9a-f]{64}$/);
    expect(knowledgeDigest({ ...item, parameterKeys: [...item.parameterKeys].reverse() }, [s2, s1], [l1])).toBe(d);
    expect(knowledgeDigest({ ...item, body: 'changed' }, [s1, s2], [l1])).not.toBe(d);
    expect(knowledgeDigest(item, [s1], [l1])).not.toBe(d);
    expect(knowledgeDigest(item, [s1, { ...s2, locator: 'p. 5' }], [l1])).not.toBe(d);
    expect(knowledgeDigest(item, [s1, s2], [])).not.toBe(d);
    // Workflow fields of a database row are not content.
    const row = { ...item, id: 'x', status: 'APPROVED', updatedAt: new Date(), approvedBy: 'u2' } as typeof item;
    expect(knowledgeDigest(row, [s1, s2], [l1])).toBe(d);
  });
});
