import {
  BlogPreview,
  ContactCTA,
  FaqSection,
  FounderSection,
  PortfolioPreview,
  ProductsPreview,
} from '../components/home/ProofAndConversion';
import {
  IndustriesPreview,
  ProcessTimeline,
  TechnologyMarquee,
} from '../components/home/EcosystemAndProcess';
import {
  AboutOverviewSection,
  CapabilityStrip,
  HeroSection,
} from '../components/home/HeroAndIntro';
import {
  BusinessTransformation,
  CoreServicesSection,
  CustomSolutionCTA,
} from '../components/home/ServicesAndModel';
import { SeoHead } from '../components/ui/SeoHead';

export function HomePage() {
  return (
    <>
      <SeoHead
        title="Suvra Technologies — Engineering Tomorrow. Empowering Today."
        description="Suvra Technologies is a Technology & Innovation Company delivering custom software, websites, mobile apps, AI automation, and cloud engineering."
      />
      <HeroSection />
      <CapabilityStrip />
      <CoreServicesSection />
      <BusinessTransformation />
      <CustomSolutionCTA />
      <IndustriesPreview />
      <PortfolioPreview />
      <ProcessTimeline />
      <TechnologyMarquee />
      <ProductsPreview />
      <AboutOverviewSection />
      <FounderSection />
      <BlogPreview />
      <FaqSection />
      <ContactCTA />
    </>
  );
}
