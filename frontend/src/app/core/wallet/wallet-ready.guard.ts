import { inject } from '@angular/core';
import { CanActivateChildFn, Router } from '@angular/router';
import { WalletService } from './wallet.service';

/**
 * Gate obligatorio del MVP: los paneles autenticados solo se operan con
 * MetaMask conectada y en la red configurada. Si falta conexión o la red es
 * incorrecta, redirige a `/app/conectar` conservando el destino.
 */
export const walletReadyGuard: CanActivateChildFn = (_childRoute, state) => {
  const wallet = inject(WalletService);
  const router = inject(Router);
  if (wallet.isConnected() && wallet.isCorrectChain()) return true;
  return router.createUrlTree(['/app/conectar'], {
    queryParams: { returnUrl: state.url },
  });
};
