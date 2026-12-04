/**
 * Plain-text welcome message for the IOIO Lab onboarding flow.
 */
export const onboardingEmailText = ({
  firstName,
}: {
  firstName: string;
}) => `Hi ${firstName},

Welcome to IOIO Lab. We’re glad you’re joining the laboratory.

What equipment or lab resources will you be using?

If you have questions or need help getting started, reply to this email and IOIO Lab Staff will be happy to help.

Kind regards,
IOIO Lab Staff
`;
