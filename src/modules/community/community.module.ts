import { configureCommunityRoutes } from './community.routes.js';
import { BaseModule } from '../../shared/module/base-module.js';
import type { ModuleMetadata } from '../../shared/module/module.types.js';


export class CommunityModule extends BaseModule {
  get metadata(): ModuleMetadata {
    return { name: 'community', version: '2.0.0', dependencies: ['auth'], description: 'Community feed, courses, messaging and notifications' };
  }
  protected registerServices(): void {}
  protected configureRoutes(): void {
    configureCommunityRoutes(this.router);
  }
}
export const createCommunityModule = (): CommunityModule => new CommunityModule();
