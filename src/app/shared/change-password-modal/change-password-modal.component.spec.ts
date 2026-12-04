import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ChangePasswordModalComponent } from './change-password-modal.component';
import { LocalDbService } from '../../services/local-db.service';
import { AlertService } from '../../services/alert-service.service';

describe('ChangePasswordModalComponent', () => {
  let fixture: ComponentFixture<ChangePasswordModalComponent>;
  let component: ChangePasswordModalComponent;
  let localDbSpy: jasmine.SpyObj<LocalDbService>;

  beforeEach(async () => {
    localDbSpy = jasmine.createSpyObj<LocalDbService>('LocalDbService', ['changePassword']);

    await TestBed.configureTestingModule({
      imports: [ChangePasswordModalComponent],
      providers: [
        AlertService,
        { provide: LocalDbService, useValue: localDbSpy },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ChangePasswordModalComponent);
    component = fixture.componentInstance;
    component.open = true;
    fixture.detectChanges();
  });

  it('validates matching password and minimum length before calling API', async () => {
    component.currentPassword = 'Temp1234';
    component.newPassword = 'short';
    component.confirmPassword = 'short';

    await component.onSubmit();
    expect(localDbSpy.changePassword).not.toHaveBeenCalled();
    expect(component.errorMessage()).toContain('al menos 6 caracteres');

    component.newPassword = 'NewPassword123!';
    component.confirmPassword = 'DifferentPassword!';
    await component.onSubmit();
    expect(localDbSpy.changePassword).not.toHaveBeenCalled();
    expect(component.errorMessage()).toContain('no coincide');
  });

  it('submits changePassword and emits passwordChanged on success', async () => {
    localDbSpy.changePassword.and.resolveTo({
      data: {
        ok: true,
        user: {
          id: 'u-1',
          email: 'user@navidad2026.com',
          role: 'authenticated',
          must_change_password: false,
          user_metadata: { username: 'User' },
        },
      },
      error: null,
    });

    const changedSpy = spyOn(component.passwordChanged, 'emit');
    component.currentPassword = 'Temp1234';
    component.newPassword = 'FinalPassword2026!';
    component.confirmPassword = 'FinalPassword2026!';

    await component.onSubmit();

    expect(localDbSpy.changePassword).toHaveBeenCalledWith('Temp1234', 'FinalPassword2026!');
    expect(changedSpy).toHaveBeenCalled();
  });

  it('prevents closing via cancel when forced is true', () => {
    component.forced = true;
    const closedSpy = spyOn(component.closed, 'emit');
    component.onCancel();
    expect(closedSpy).not.toHaveBeenCalled();
  });

  it('toggles visibility independently for each password input', () => {
    expect(component.showCurrentPassword()).toBeFalse();
    expect(component.showNewPassword()).toBeFalse();
    expect(component.showConfirmPassword()).toBeFalse();

    component.togglePasswordField('new');
    expect(component.showCurrentPassword()).toBeFalse();
    expect(component.showNewPassword()).toBeTrue();
    expect(component.showConfirmPassword()).toBeFalse();

    component.togglePasswordField('new');
    expect(component.showNewPassword()).toBeFalse();
  });
});
