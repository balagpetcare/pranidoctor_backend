import { createAnimal } from "@/lib/animal-registry/service";
import { setAnimalCreator } from '../../../../../../../../../../modules/farm-ops/change-request.service.js';

setAnimalCreator(createAnimal);

export { handleRequestDecide as POST } from '@auth/compat/farm-ops-daily.adapter.js';
