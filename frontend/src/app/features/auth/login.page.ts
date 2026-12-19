import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  UiAlertComponent,
  UiBadgeComponent,
  UiButtonComponent,
  UiFormFieldComponent,
  UiIconComponent,
  UiInputComponent,
  UiToastService,
} from '@conecta-labs/ui';
import { AuthService } from '../../core/auth/auth.service';
import { safeReturnUrl } from '../../core/auth/auth.guards';
import { homeForRole } from '../../core/models/electoral.models';
import { RuntimeConfigService } from '../../core/config/runtime-config.service';
import { DEMO_PASSWORD } from '../../core/temporary/demo-data';
import { WalletService } from '../../core/wallet/wallet.service';
import { BrandMarkComponent } from '../../shared/components/brand-mark/brand-mark.component';
import { DemoModeBannerComponent } from '../../shared/components/demo-mode-banner/demo-mode-banner.component';

interface DemoAccess {
  email: string;
  roleLabel: string;
  icon: string;
  description: string;
}

@Component({
  selector: 'app-login-page',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    RouterLink,
    UiAlertComponent,
    UiBadgeComponent,
    UiButtonComponent,
    UiFormFieldComponent,
    UiIconComponent,
    UiInputComponent,
    BrandMarkComponent,
    DemoModeBannerComponent,
  ],
  templateUrl: './login.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoginPage {
  private readonly fb = inject(FormBuilder);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly toast = inject(UiToastService);
  readonly auth = inject(AuthService);
  readonly runtime = inject(RuntimeConfigService);
  readonly wallet = inject(WalletService);

  readonly submitted = signal(false);
  readonly expiredNotice = signal(this.route.snapshot.queryParamMap.get('expired') === '1');
  readonly demoPassword = DEMO_PASSWORD;
  readonly demoAccess: readonly DemoAccess[] = [
    {
      email: 'votante@demo.votochain.pe',
      roleLabel: 'Votante',
      icon: 'check-square',
      description: 'Panel, cédulas y comprobante',
    },
    {
      email: 'admin@demo.votochain.pe',
      roleLabel: 'Admin. electoral',
      icon: 'settings',
      description: 'Elecciones, padrón y credenciales',
    },
    {
      email: 'auditor@demo.votochain.pe',
      roleLabel: 'Personero / Auditor',
      icon: 'shield-check',
      description: 'Resultados y evidencia',
    },
  ];

  readonly form = this.fb.nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required, Validators.minLength(6)]],
  });

  readonly errorMessage = computed(() => this.auth.error()?.message ?? '');
  readonly loading = this.auth.loading;

  fieldError(name: 'email' | 'password'): string {
    const control = this.form.controls[name];
    if (!control.touched && !this.submitted()) return '';
    if (control.hasError('required')) {
      return name === 'email' ? 'Ingresa tu correo institucional.' : 'Ingresa tu contraseña.';
    }
    if (control.hasError('email')) return 'Ingresa un correo con formato válido.';
    if (control.hasError('minlength')) return 'La contraseña debe tener al menos 6 caracteres.';
    return '';
  }

  async submit(): Promise<void> {
    this.submitted.set(true);
    this.expiredNotice.set(false);
    this.form.markAllAsTouched();
    if (this.form.invalid || this.loading()) return;
    await this.loginWith(this.form.controls.email.value, this.form.controls.password.value);
  }

  async useDemo(access: DemoAccess): Promise<void> {
    if (this.loading()) return;
    this.form.setValue({ email: access.email, password: DEMO_PASSWORD });
    this.submitted.set(true);
    this.expiredNotice.set(false);
    await this.loginWith(access.email, DEMO_PASSWORD);
  }

  private async loginWith(email: string, password: string): Promise<void> {
    try {
      const user = await this.auth.login(email, password);
      this.toast.success(`Hola, ${user.fullName}`, 'Sesión iniciada correctamente.');
      const fallback = homeForRole(user.role);
      const returnUrl = safeReturnUrl(this.route.snapshot.queryParamMap.get('returnUrl'), fallback);
      const walletReady = this.wallet.isConnected() && this.wallet.isCorrectChain();
      const destination = walletReady
        ? returnUrl
        : this.router.createUrlTree(['/app/conectar'], { queryParams: { returnUrl } }).toString();
      await this.router.navigateByUrl(destination);
    } catch {
      // El error queda en auth.error() y se muestra en el formulario.
    }
  }
}
