import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, withComponentInputBinding, withInMemoryScrolling } from '@angular/router';
import { UI_STATUS_MAPS, UiStatusMap } from '@conecta-labs/ui';
import { AuthGateway, HttpAuthGateway } from './core/auth/auth.gateway';
import { authInterceptor } from './core/http/auth.interceptor';
import { apiErrorInterceptor } from './core/http/api-error.interceptor';
import { ChainGateway } from './core/chain/chain-gateway';
import { ContractService } from './core/chain/contract.service';
import { RuntimeConfigService } from './core/config/runtime-config.service';
import { provideRuntimeConfig } from './core/config/runtime-config.provider';
import { ElectoralApi } from './core/api/electoral-api';
import { HttpElectoralApi } from './core/api/http-electoral.api';
import { TemporaryAuthGateway } from './core/temporary/temporary-auth.gateway';
import { TemporaryChainGateway } from './core/temporary/temporary-chain.gateway';
import { TemporaryElectoralApi } from './core/temporary/temporary-electoral.api';
import { routes } from './app.routes';

const STATUS_MAPS: Record<string, UiStatusMap> = {
  electoral: {
    '0': { label: 'Preparación', color: 'amber', icon: 'clock' },
    '1': { label: 'Abierta', color: 'emerald', icon: 'check-circle' },
    '2': { label: 'Cerrada', color: 'slate', icon: 'lock' },
  },
  credencial: {
    valida: { label: 'Credencial válida', color: 'emerald', icon: 'shield-check' },
    revocada: { label: 'Credencial revocada', color: 'rose', icon: 'shield-alert' },
  },
};

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRuntimeConfig(),
    provideRouter(
      routes,
      withComponentInputBinding(),
      withInMemoryScrolling({ scrollPositionRestoration: 'top' }),
    ),
    provideHttpClient(withInterceptors([authInterceptor, apiErrorInterceptor])),
    { provide: UI_STATUS_MAPS, useValue: STATUS_MAPS },
    {
      provide: AuthGateway,
      useFactory: (runtime: RuntimeConfigService, http: HttpAuthGateway, temporary: TemporaryAuthGateway) =>
        runtime.isTemporaryDemo() ? temporary : http,
      deps: [RuntimeConfigService, HttpAuthGateway, TemporaryAuthGateway],
    },
    {
      provide: ElectoralApi,
      useFactory: (runtime: RuntimeConfigService, http: HttpElectoralApi, temporary: TemporaryElectoralApi) =>
        runtime.isTemporaryDemo() ? temporary : http,
      deps: [RuntimeConfigService, HttpElectoralApi, TemporaryElectoralApi],
    },
    {
      provide: ChainGateway,
      useFactory: (runtime: RuntimeConfigService, temporary: TemporaryChainGateway, contract: ContractService) =>
        runtime.isTemporaryDemo() ? temporary : contract,
      deps: [RuntimeConfigService, TemporaryChainGateway, ContractService],
    },
  ],
};
