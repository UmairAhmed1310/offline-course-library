/** Structural and cross-reference checks for olib-outcome-skill-mapping/1. */
export function validateBundle(bundle) {
  const errors = [];
  const add = (path, message) => errors.push(`${path}: ${message}`);
  if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle)) return ['$: bundle must be an object'];
  if (bundle.schema !== 'olib-outcome-skill-mapping/1') add('schema', 'unsupported schema identifier');
  if (!bundle.taxonomy || typeof bundle.taxonomy.version !== 'string') add('taxonomy.version', 'required taxonomy version missing');
  const snapshots = new Map();
  for (const [i, source] of (Array.isArray(bundle.source_snapshots) ? bundle.source_snapshots : []).entries()) {
    if (!source?.id) add(`source_snapshots[${i}]`, 'source id is required');
    else if (snapshots.has(source.id)) add(`source_snapshots[${i}].id`, 'duplicate source id');
    else snapshots.set(source.id, source);
  }
  const concepts = new Map();
  for (const [i, concept] of (Array.isArray(bundle.concepts) ? bundle.concepts : []).entries()) {
    if (!concept?.id) { add(`concepts[${i}].id`, 'concept id is required'); continue; }
    if (concepts.has(concept.id)) add(`concepts[${i}].id`, 'duplicate concept id');
    else concepts.set(concept.id, concept);
    for (const ref of concept.source_refs ?? []) if (!snapshots.has(ref)) add(`concepts[${i}].source_refs`, `unknown source reference ${ref}`);
  }
  const mappingIds = new Set();
  for (const [i, mapping] of (Array.isArray(bundle.mappings) ? bundle.mappings : []).entries()) {
    const path = `mappings[${i}]`;
    if (!mapping?.id) add(`${path}.id`, 'mapping id is required');
    else if (mappingIds.has(mapping.id)) add(`${path}.id`, 'duplicate mapping id');
    else mappingIds.add(mapping.id);
    if (mapping?.taxonomy_version !== bundle.taxonomy?.version) add(`${path}.taxonomy_version`, 'must match bundle taxonomy version');
    for (const side of ['from', 'to']) {
      const endpoint = mapping?.[side];
      const target = endpoint && concepts.get(endpoint.id);
      if (!target) add(`${path}.${side}`, `unknown concept ${endpoint?.id ?? '(missing)'}`);
      else {
        if (target.type !== endpoint.type) add(`${path}.${side}.type`, `does not match concept type ${target.type}`);
        const suffixByType = { programme_outcome: 'OUT', course_outcome: 'OUT', skill: 'SKL', module: 'MOD', activity: 'ACT', assessment_item: 'ASM' };
        if (!endpoint.id.includes(`-${suffixByType[endpoint.type]}-`)) add(`${path}.${side}.id`, 'ID namespace does not match endpoint type');
        if (target.status === 'deprecated' || target.status === 'superseded') add(`${path}.${side}`, `concept ${target.id} is ${target.status}; resolve through an explicit reviewed migration`);
      }
    }
    for (const ref of mapping?.source_refs ?? []) if (!snapshots.has(ref)) add(`${path}.source_refs`, `unknown source reference ${ref}`);
    const pair = `${mapping?.relationship}:${mapping?.from?.type}->${mapping?.to?.type}`;
    const allowedPairs = new Set([
      'supports:programme_outcome->skill', 'supports:course_outcome->skill',
      'introduces:module->skill', 'practises:activity->skill',
      'assesses:assessment_item->skill', 'assesses:assessment_item->course_outcome',
      'assesses:assessment_item->programme_outcome'
    ]);
    if (!allowedPairs.has(pair)) add(`${path}.relationship`, `unsupported relationship/endpoints combination ${pair}`);
    if (mapping?.decision === 'approved') {
      if (!mapping.reviewer_ref) add(`${path}.reviewer_ref`, 'required for approved mapping');
      if (mapping.author_ref && mapping.author_ref === mapping.reviewer_ref) add(`${path}.reviewer_ref`, 'author cannot be sole subject approver');
      if (!mapping.decided_on) add(`${path}.decided_on`, 'required for approved mapping');
      if (!mapping.rights_ref) add(`${path}.rights_ref`, 'required for approved mapping');
      if (mapping.source_refs?.some(ref => ['unknown', 'permission_required', 'restricted'].includes(snapshots.get(ref)?.rights_status))) {
        add(`${path}.source_refs`, 'approved mapping cannot rely on unresolved or restricted source rights');
      }
    }
  }
  return errors;
}
