import { LegalPolicyLayout } from '../components/legal/LegalPolicyLayout';
import { getLegalPolicyBySlug } from '../data/legalPolicies';

export function PrivacyPolicyPage() {
  return <LegalPolicyLayout policy={getLegalPolicyBySlug('privacy-policy')} />;
}

export function TermsConditionsPage() {
  return <LegalPolicyLayout policy={getLegalPolicyBySlug('terms-and-conditions')} />;
}

export function RefundPolicyPage() {
  return <LegalPolicyLayout policy={getLegalPolicyBySlug('refund-policy')} />;
}

export function CookiePolicyPage() {
  return <LegalPolicyLayout policy={getLegalPolicyBySlug('cookie-policy')} />;
}
