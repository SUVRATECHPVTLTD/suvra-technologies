import type { MediaScreeningStatus } from '../../db/constants';
import { ApiError } from '../errors';
import type { RuntimeConfig } from '../../types/api';

export interface MediaScreeningResult {
  status: MediaScreeningStatus;
  provider: string;
  flaggedReason?: string;
  advisoryNote: string;
}

export interface MediaScreeningProvider {
  readonly mode: 'synthetic_local' | 'fail_closed_unconfigured' | 'external_webhook';
  screenBinary(params: {
    bytes: Uint8Array;
    mimeType: string;
    config: RuntimeConfig;
  }): Promise<MediaScreeningResult>;
}

const EICAR_TEST_SIGNATURE = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

export const localSyntheticScreeningProvider: MediaScreeningProvider = {
  mode: 'synthetic_local',
  async screenBinary(params): Promise<MediaScreeningResult> {
    if (params.config.appEnv !== 'local') {
      throw new ApiError(
        500,
        'CONFIG_ERROR',
        'Synthetic local malware screening provider is strictly forbidden outside local development.'
      );
    }

    const ascii = new TextDecoder('latin1').decode(params.bytes);
    if (ascii.includes(EICAR_TEST_SIGNATURE) || ascii.includes('SUVRA_TEST_MALWARE_FLAG')) {
      return {
        status: 'quarantined_flagged',
        provider: 'synthetic_local_v1',
        flaggedReason: 'Synthetic local malware test pattern detected.',
        advisoryNote:
          'Local synthetic screening flagged a test signature. Synthetic mode does not perform real AV inspection.',
      };
    }

    return {
      status: 'passed_synthetic_local',
      provider: 'synthetic_local_v1',
      advisoryNote:
        'Passed local synthetic screening only; real antivirus scanning requires an external scanner before production.',
    };
  },
};

export const failClosedUnconfiguredScreeningProvider: MediaScreeningProvider = {
  mode: 'fail_closed_unconfigured',
  async screenBinary(): Promise<MediaScreeningResult> {
    return {
      status: 'unconfigured_blocked',
      provider: 'fail_closed_unconfigured',
      flaggedReason:
        'No external malware screening provider is configured for this non-local environment.',
      advisoryNote: 'Blocked fail-closed until an approved screening integration is provisioned.',
    };
  },
};

export function resolveMediaScreeningProvider(config: RuntimeConfig): MediaScreeningProvider {
  if (config.mediaScreeningMode === 'synthetic_local') {
    if (config.appEnv !== 'local') {
      throw new ApiError(
        500,
        'CONFIG_ERROR',
        'Synthetic local malware screening cannot be selected outside local development.'
      );
    }
    return localSyntheticScreeningProvider;
  }

  return failClosedUnconfiguredScreeningProvider;
}
