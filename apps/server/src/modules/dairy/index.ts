import { farmerRouter } from '../../routes/farmer.routes';
import { milkRouter } from '../../routes/milk.routes';

// Keep the existing URLs while grouping dairy entry points in one module.
export { farmerRouter, milkRouter };
