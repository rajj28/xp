/**
 * src/admin.mjs - T2 interface stubs
 */

export class AdminError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'AdminError';
    this.status = status;
  }
}

export function createAdmin({ apiUrl, masterKey, envKey, projectId, fetchImpl = globalThis.fetch }) {
  // Stub - tests inject real implementation
  return {
    async createFeature({ name, initialValue, description }) {
      return { id: 1, name, initial_value: initialValue, description };
    },
    async createMvOption({ featureId, value, key }) {
      return { id: 2, feature: featureId, string_value: value, key };
    },
    async createMetric({ name, event, aggregation, direction, description }) {
      return { id: 3, name, event, aggregation, direction, description };
    },
    async createExperiment({ featureId, name, hypothesis, metrics, controlValue, options }) {
      return {
        id: 4,
        feature: { id: featureId, name, type: 'MULTIVARIATE', initial_value: controlValue, multivariate_options: [] },
        name,
        hypothesis,
        metrics,
        experiment_rollout: { controlValue, options },
      };
    },
    async startExperiment(id) {},
    async pauseExperiment(id) {},
    async findExperimentByFlag(flag) {
      return null;
    },
    async refreshResults(id) {},
    async getResults(id) {
      return { results: { payload: { metrics: [] }, metrics: [] } };
    },
    async getExposures(id) {},
    async completeExperiment(id, { decision, variant }) {},
  };
}