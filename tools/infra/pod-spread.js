'use strict';

/**
 * Find Deployments with no node spread rule or with the default 300 s node-failure tolerations
 * (#1038). A Deployment that mounts a PersistentVolumeClaim is stateful and keeps the defaults.
 */

const FAILURE_TAINTS = ['node.kubernetes.io/not-ready', 'node.kubernetes.io/unreachable'];
const TOLERATION_SECONDS = 30;

function mountsVolumeClaim(podSpec) {
  return (podSpec.volumes ?? []).some((volume) => volume.persistentVolumeClaim);
}

function problemsFor(doc) {
  const podSpec = doc.spec?.template?.spec ?? {};
  const podLabels = doc.spec?.template?.metadata?.labels ?? {};
  const found = [];

  const spread = (podSpec.topologySpreadConstraints ?? []).find(
    (c) => c.topologyKey === 'kubernetes.io/hostname' && c.whenUnsatisfiable === 'ScheduleAnyway',
  );
  if (!spread) {
    found.push('no hostname spread constraint with whenUnsatisfiable: ScheduleAnyway');
  } else {
    const selector = spread.labelSelector?.matchLabels ?? {};
    const keys = Object.keys(selector);
    if (keys.length === 0 || keys.some((key) => podLabels[key] !== selector[key])) {
      found.push('spread labelSelector does not match the pod template labels');
    }
  }

  for (const key of FAILURE_TAINTS) {
    const toleration = (podSpec.tolerations ?? []).find(
      (t) => t.key === key && t.effect === 'NoExecute' && t.operator === 'Exists',
    );
    if (toleration?.tolerationSeconds !== TOLERATION_SECONDS) {
      found.push(`${key} is not tolerated for ${TOLERATION_SECONDS} s`);
    }
  }
  return found;
}

function findSpreadProblems(documents) {
  const items = [];
  for (const doc of documents) {
    if (doc.kind !== 'Deployment') continue;
    if (mountsVolumeClaim(doc.spec?.template?.spec ?? {})) continue;
    for (const reason of problemsFor(doc)) {
      items.push(`Deployment/${doc.metadata.name}: ${reason}`);
    }
  }
  if (items.length === 0) return [];
  return [
    {
      headline: 'Deployments lack the node spread rule or the 30 s node-failure tolerations',
      detail: [
        'Add topologySpreadConstraints and both tolerations to the pod template (#1038).',
        'A Deployment that mounts a PersistentVolumeClaim is exempt.',
      ],
      items,
    },
  ];
}

module.exports = { findSpreadProblems };
