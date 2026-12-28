// Run separately from server CI. This exercise also needs console/api dependencies.
import base from '../vitest.config.js';

export default { ...base, test: { ...base.test, include: ['qa/*.test.ts'] } };
