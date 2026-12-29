import { BaseModule } from '../../shared/module/base-module.js';
import type { ModuleMetadata } from '../../shared/module/module.types.js';
import { configureHaatRoutes } from './haat.routes.js';
export class HaatModule extends BaseModule {
  get metadata(): ModuleMetadata { return { name: 'haat', version: '1.0.0', dependencies: ['auth', 'users'], description: 'Haat marketplace listings and contact' }; }
  protected registerServices(): void {}
  protected configureRoutes(): void { configureHaatRoutes(this.router); }
}
export function createHaatModule(): HaatModule { return new HaatModule(); }
