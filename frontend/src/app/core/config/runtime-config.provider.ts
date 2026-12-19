import { EnvironmentProviders, inject, provideAppInitializer } from '@angular/core';
import { RuntimeConfigService } from './runtime-config.service';

/** Carga `config.json` antes de crear la aplicación. */
export function provideRuntimeConfig(): EnvironmentProviders {
  return provideAppInitializer(() => inject(RuntimeConfigService).load());
}
