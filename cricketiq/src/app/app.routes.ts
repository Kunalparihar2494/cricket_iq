import { Routes } from '@angular/router';
import { adminGuard } from './core/guards/admin.guard';
import { AdminDashboardComponent } from './features/admin/admin-dashboard/admin-dashboard.component';
import { AdminLoginComponent } from './features/admin/admin-login/admin-login.component';
import { DashboardComponent } from './features/dashboard/dashboard.component';
import { HomeComponent } from './features/home/home.component';
import { CompliancePageComponent } from './features/legal/compliance-page.component';

export const routes: Routes = [
  {
    path: '',
    component: HomeComponent,
  },
  {
    path: 'reports',
    component: DashboardComponent,
  },
  {
    path: 'terms',
    component: CompliancePageComponent,
    data: { policy: 'terms' },
  },
  {
    path: 'refund-policy',
    component: CompliancePageComponent,
    data: { policy: 'refund' },
  },
  {
    path: 'privacy-policy',
    component: CompliancePageComponent,
    data: { policy: 'privacy' },
  },
  {
    path: 'delivery-policy',
    component: CompliancePageComponent,
    data: { policy: 'delivery' },
  },
  {
    path: 'contact',
    component: CompliancePageComponent,
    data: { policy: 'contact' },
  },
  {
    path: 'admin/login',
    component: AdminLoginComponent,
  },
  {
    path: 'admin',
    component: AdminDashboardComponent,
    canActivate: [adminGuard],
  },
  {
    path: '**',
    redirectTo: '',
  },
];
