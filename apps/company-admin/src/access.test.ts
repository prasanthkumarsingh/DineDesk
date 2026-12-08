import {it,expect} from 'vitest';
import {canAccessRoute,roles} from './model';
it('guards direct and nested customer routes for each company role',()=>{
 const cases:Record<string,readonly string[]>={
  'Super Admin':['/','/customers','/onboarding','/plans','/devices','/team','/support','/audit','/settings','/customers/r_81cf','/customers/r_81cf/branches','/customers/r_81cf/owners','/customers/r_81cf/subscription','/customers/r_81cf/devices','/customers/r_81cf/support','/customers/r_81cf/audit'],
  'Operations Admin':['/','/customers','/onboarding','/devices','/support','/audit','/customers/r_81cf','/customers/r_81cf/branches','/customers/r_81cf/owners','/customers/r_81cf/devices','/customers/r_81cf/support','/customers/r_81cf/audit'],
  Sales:['/','/customers','/onboarding','/customers/r_81cf','/customers/r_81cf/owners'],
  Billing:['/','/customers','/plans','/audit','/customers/r_81cf','/customers/r_81cf/subscription','/customers/r_81cf/audit'],
  Support:['/','/customers','/support','/customers/r_81cf','/customers/r_81cf/support'],
  'Read-only Analyst':['/']
 };
 for(const role of roles)for(const route of [...cases['Super Admin'],'/unknown','/customers/r_81cf/unknown'])expect(canAccessRoute(role,route),`${role}: ${route}`).toBe(cases[role].includes(route));
});
