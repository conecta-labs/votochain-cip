import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  ActivatedRouteSnapshot,
  Router,
  RouterStateSnapshot,
  UrlTree,
  provideRouter,
} from '@angular/router';
import { describe, expect, it } from 'vitest';
import { WalletService } from './wallet.service';
import { walletReadyGuard } from './wallet-ready.guard';

describe('walletReadyGuard (gate MetaMask en paneles autenticados)', () => {
  it('redirige a /app/conectar con returnUrl si falta MetaMask o la red es incorrecta', () => {
    const connected = signal(false);
    const correctChain = signal(false);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: WalletService,
          useValue: { isConnected: connected, isCorrectChain: correctChain },
        },
      ],
    });
    const router = TestBed.inject(Router);
    const child = {} as ActivatedRouteSnapshot;
    const state = { url: '/app/admin' } as RouterStateSnapshot;
    const run = () =>
      TestBed.runInInjectionContext(() => walletReadyGuard(child, state)) as boolean | UrlTree;

    const result = run();
    expect(result instanceof UrlTree).toBe(true);
    expect(router.serializeUrl(result as UrlTree)).toBe('/app/conectar?returnUrl=%2Fapp%2Fadmin');

    connected.set(true);
    expect(run() instanceof UrlTree).toBe(true);

    correctChain.set(true);
    expect(run()).toBe(true);
  });
});
