/**
 * Tests du wrapper défensif healthConnect : le module natif est absent sous
 * Jest, toutes les fonctions doivent dégrader proprement (null / false).
 */

type HealthConnectService = typeof import('../healthConnect');

const ALL_GRANTED = [
  { accessType: 'read', recordType: 'ActiveCaloriesBurned' },
  { accessType: 'read', recordType: 'TotalCaloriesBurned' },
  { accessType: 'read', recordType: 'Steps' },
];

function loadService(): HealthConnectService {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('../healthConnect') as HealthConnectService;
}

describe('healthConnect', () => {
  let warnSpy: jest.SpiedFunction<typeof console.warn>;

  beforeEach(() => {
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    warnSpy.mockRestore();
    jest.resetModules();
    jest.dontMock('react-native-health-connect');
  });

  it('dégrade proprement quand le module natif est absent (vrai module, plateforme non Android)', async () => {
    const service = loadService();
    await expect(service.isHealthConnectAvailable()).resolves.toBe(false);
    await expect(service.hasHealthPermissions()).resolves.toBe(false);
    await expect(service.readCaloriesBurnedToday()).resolves.toBeNull();
    await expect(service.readStepsToday()).resolves.toBeNull();
    expect(warnSpy).toHaveBeenCalledWith('[healthConnect] getSdkStatus', expect.any(Error));
    expect(warnSpy).toHaveBeenCalledWith(
      '[healthConnect] getGrantedPermissions',
      expect.any(Error)
    );
    expect(warnSpy).toHaveBeenCalledWith(
      '[healthConnect] readCaloriesBurnedToday',
      expect.any(Error)
    );
    expect(warnSpy).toHaveBeenCalledWith('[healthConnect] readStepsToday', expect.any(Error));
  });

  it('dégrade proprement quand le require du module échoue', async () => {
    jest.doMock('react-native-health-connect', () => {
      throw new Error('Native module not linked');
    });
    const service = loadService();
    await expect(service.isHealthConnectAvailable()).resolves.toBe(false);
    await expect(service.hasHealthPermissions()).resolves.toBe(false);
    await expect(service.readCaloriesBurnedToday()).resolves.toBeNull();
    await expect(service.readStepsToday()).resolves.toBeNull();
  });

  it('retourne false/null quand les appels natifs rejettent', async () => {
    jest.doMock('react-native-health-connect', () => ({
      SdkAvailabilityStatus: { SDK_AVAILABLE: 3 },
      getSdkStatus: jest.fn().mockRejectedValue(new Error('boom')),
      initialize: jest.fn().mockRejectedValue(new Error('boom')),
      getGrantedPermissions: jest.fn().mockRejectedValue(new Error('boom')),
      readRecords: jest.fn().mockRejectedValue(new Error('boom')),
    }));
    const service = loadService();
    await expect(service.isHealthConnectAvailable()).resolves.toBe(false);
    await expect(service.hasHealthPermissions()).resolves.toBe(false);
    await expect(service.readCaloriesBurnedToday()).resolves.toBeNull();
    await expect(service.readStepsToday()).resolves.toBeNull();
  });

  /**
   * Les calories se lisent par AGRÉGAT, comme les pas : additionner les
   * enregistrements bruts comptait deux fois la dépense vue par la montre et
   * par le téléphone.
   */
  it('lit les calories du jour par agrégat, sans doubler deux sources', async () => {
    jest.doMock('react-native-health-connect', () => ({
      SdkAvailabilityStatus: { SDK_AVAILABLE: 3 },
      getSdkStatus: jest.fn().mockResolvedValue(3),
      initialize: jest.fn().mockResolvedValue(true),
      getGrantedPermissions: jest.fn().mockResolvedValue(ALL_GRANTED),
      // Montre et téléphone ont écrit la même dépense : la somme brute la double.
      readRecords: jest.fn().mockResolvedValue({
        records: [{ energy: { inKilocalories: 300.4 } }, { energy: { inKilocalories: 300.4 } }],
      }),
      aggregateRecord: jest.fn(({ recordType }: { recordType: string }) =>
        Promise.resolve(
          recordType === 'ActiveCaloriesBurned'
            ? { ACTIVE_CALORIES_TOTAL: { inKilocalories: 300.4 }, dataOrigins: ['montre', 'telephone'] }
            : { ENERGY_TOTAL: { inKilocalories: 2200.6 }, dataOrigins: ['montre'] }
        )
      ),
    }));
    const service = loadService();
    await expect(service.isHealthConnectAvailable()).resolves.toBe(true);
    await expect(service.hasHealthPermissions()).resolves.toBe(true);
    await expect(service.readCaloriesBurnedToday()).resolves.toEqual({
      active: 300,
      total: 2201,
    });
  });

  it('garde les calories actives quand la dépense totale est refusée', async () => {
    jest.doMock('react-native-health-connect', () => ({
      initialize: jest.fn().mockResolvedValue(true),
      aggregateRecord: jest.fn(({ recordType }: { recordType: string }) =>
        recordType === 'ActiveCaloriesBurned'
          ? Promise.resolve({ ACTIVE_CALORIES_TOTAL: { inKilocalories: 300 }, dataOrigins: ['montre'] })
          : Promise.reject(new Error('permission refusée'))
      ),
    }));
    const service = loadService();
    await expect(service.readCaloriesBurnedToday()).resolves.toEqual({ active: 300, total: 0 });
  });

  it('ignore une dépense totale que personne n’a mesurée', async () => {
    jest.doMock('react-native-health-connect', () => ({
      initialize: jest.fn().mockResolvedValue(true),
      aggregateRecord: jest.fn(({ recordType }: { recordType: string }) =>
        Promise.resolve(
          recordType === 'ActiveCaloriesBurned'
            ? { dataOrigins: [] }
            : { ENERGY_TOTAL: { inKilocalories: 1565.5 }, dataOrigins: [] }
        )
      ),
    }));
    const service = loadService();
    await expect(service.readCaloriesBurnedToday()).resolves.toEqual({ active: 0, total: 0 });
  });

  /**
   * Regression Samsung (2026-11-06, Galaxy A32 : « Health Connect connecte, pas
   * de pas »). Les pas du jour se lisent par AGREGAT, comme l'historique :
   * Health Connect deduplique alors les sources selon la priorite choisie par
   * l'utilisateur (montre + telephone) et compte la part du jour d'un
   * enregistrement qui deborde de la plage — Samsung Health ecrit un seul
   * enregistrement pour la journee, mis a jour au fil de l'eau. La somme des
   * enregistrements bruts, elle, double les pas vus par deux appareils et
   * ignore un enregistrement qui n'est pas entierement contenu dans la plage.
   */
  function mockStepsSources() {
    // Deux appareils ont vu les memes 5000 pas : brut = 10000, agregat = 5000.
    const readRecords = jest.fn().mockResolvedValue({
      records: [{ count: 5000 }, { count: 5000 }],
    });
    const aggregateRecord = jest.fn().mockResolvedValue({ COUNT_TOTAL: 5000, dataOrigins: [] });
    jest.doMock('react-native-health-connect', () => ({
      SdkAvailabilityStatus: { SDK_AVAILABLE: 3 },
      getSdkStatus: jest.fn().mockResolvedValue(3),
      initialize: jest.fn().mockResolvedValue(true),
      readRecords,
      aggregateRecord,
    }));
    return { aggregateRecord };
  }

  function expectTodayStepsAggregate(aggregateRecord: jest.Mock) {
    expect(aggregateRecord).toHaveBeenCalledTimes(1);
    expect(aggregateRecord).toHaveBeenCalledWith({
      recordType: 'Steps',
      timeRangeFilter: {
        operator: 'between',
        startTime: expect.any(String),
        endTime: expect.any(String),
      },
    });
    const start = new Date(aggregateRecord.mock.calls[0][0].timeRangeFilter.startTime);
    expect([start.getHours(), start.getMinutes(), start.getSeconds(), start.getMilliseconds()]).toEqual([0, 0, 0, 0]);
  }

  it('lit les pas du jour par agregat (sources dedupliquees) depuis minuit local', async () => {
    const { aggregateRecord } = mockStepsSources();
    const service = loadService();

    await expect(service.readStepsToday()).resolves.toBe(5000);
    expectTodayStepsAggregate(aggregateRecord);
  });

  it('le widget lit les pas du jour par le meme agregat', async () => {
    const { aggregateRecord } = mockStepsSources();
    const service = loadService();

    await expect(service.readStepsTodayInBackground()).resolves.toEqual({ ok: true, steps: 5000 });
    expectTodayStepsAggregate(aggregateRecord);
  });

  it('renvoie 0 pas quand Health Connect n a aucune donnee du jour', async () => {
    jest.doMock('react-native-health-connect', () => ({
      initialize: jest.fn().mockResolvedValue(true),
      aggregateRecord: jest.fn().mockResolvedValue({ dataOrigins: [] }),
    }));
    const service = loadService();

    await expect(service.readStepsToday()).resolves.toBe(0);
  });

  it('signale indisponible quand le SDK ne rapporte pas SDK_AVAILABLE', async () => {
    jest.doMock('react-native-health-connect', () => ({
      SdkAvailabilityStatus: { SDK_AVAILABLE: 3 },
      getSdkStatus: jest.fn().mockResolvedValue(1),
    }));
    const service = loadService();
    await expect(service.isHealthConnectAvailable()).resolves.toBe(false);
  });

  it('hasHealthPermissions retourne false si les permissions sont partielles', async () => {
    jest.doMock('react-native-health-connect', () => ({
      initialize: jest.fn().mockResolvedValue(true),
      getGrantedPermissions: jest
        .fn()
        .mockResolvedValue([{ accessType: 'read', recordType: 'Steps' }]),
    }));
    const service = loadService();
    await expect(service.hasHealthPermissions()).resolves.toBe(false);
  });

  it('initialise le client avant de lire les permissions déjà accordées', async () => {
    let initialized = false;
    const initialize = jest.fn(async () => {
      initialized = true;
      return true;
    });
    const getGrantedPermissions = jest.fn(async () => {
      if (!initialized) throw new Error('client is not initialized');
      return ALL_GRANTED;
    });
    jest.doMock('react-native-health-connect', () => ({
      initialize,
      getGrantedPermissions,
    }));

    const service = loadService();
    await expect(service.hasHealthPermissions()).resolves.toBe(true);
    expect(initialize).toHaveBeenCalledTimes(1);
    expect(getGrantedPermissions).toHaveBeenCalledTimes(1);
  });

  describe('getHealthConnectStatus', () => {
    const SDK = {
      SDK_UNAVAILABLE: 1,
      SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED: 2,
      SDK_AVAILABLE: 3,
    };

    it("retourne 'unavailable' quand le module natif est absent", async () => {
      const service = loadService();
      await expect(service.getHealthConnectStatus()).resolves.toBe('unavailable');
    });

    it("retourne 'available' quand le SDK rapporte SDK_AVAILABLE", async () => {
      jest.doMock('react-native-health-connect', () => ({
        SdkAvailabilityStatus: SDK,
        getSdkStatus: jest.fn().mockResolvedValue(3),
        initialize: jest.fn().mockResolvedValue(true),
      }));
      const service = loadService();
      await expect(service.getHealthConnectStatus()).resolves.toBe('available');
    });

    it("retourne 'not-installed' quand le SDK rapporte SDK_UNAVAILABLE", async () => {
      jest.doMock('react-native-health-connect', () => ({
        SdkAvailabilityStatus: SDK,
        getSdkStatus: jest.fn().mockResolvedValue(1),
      }));
      const service = loadService();
      await expect(service.getHealthConnectStatus()).resolves.toBe('not-installed');
    });

    it("retourne 'needs-update' quand une mise à jour du provider est requise", async () => {
      jest.doMock('react-native-health-connect', () => ({
        SdkAvailabilityStatus: SDK,
        getSdkStatus: jest.fn().mockResolvedValue(2),
      }));
      const service = loadService();
      await expect(service.getHealthConnectStatus()).resolves.toBe('needs-update');
    });

    it("retourne 'unavailable' quand getSdkStatus rejette", async () => {
      jest.doMock('react-native-health-connect', () => ({
        SdkAvailabilityStatus: SDK,
        getSdkStatus: jest.fn().mockRejectedValue(new Error('boom')),
      }));
      const service = loadService();
      await expect(service.getHealthConnectStatus()).resolves.toBe('unavailable');
    });
  });

  describe('requestHealthPermissionsWithStatus', () => {
    const SDK = {
      SDK_UNAVAILABLE: 1,
      SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED: 2,
      SDK_AVAILABLE: 3,
    };

    it('ne tente pas requestPermission si Health Connect n’est pas installé', async () => {
      const requestPermission = jest.fn();
      jest.doMock('react-native-health-connect', () => ({
        SdkAvailabilityStatus: SDK,
        getSdkStatus: jest.fn().mockResolvedValue(1),
        requestPermission,
      }));
      const service = loadService();
      await expect(service.requestHealthPermissionsWithStatus()).resolves.toEqual({
        status: 'not-installed',
        granted: false,
      });
      expect(requestPermission).not.toHaveBeenCalled();
    });

    it('remonte needs-update sans tenter requestPermission', async () => {
      jest.doMock('react-native-health-connect', () => ({
        SdkAvailabilityStatus: SDK,
        getSdkStatus: jest.fn().mockResolvedValue(2),
        requestPermission: jest.fn(),
      }));
      const service = loadService();
      await expect(service.requestHealthPermissionsWithStatus()).resolves.toEqual({
        status: 'needs-update',
        granted: false,
      });
    });

    it('retourne granted true quand toutes les permissions sont accordées', async () => {
      jest.doMock('react-native-health-connect', () => ({
        SdkAvailabilityStatus: SDK,
        getSdkStatus: jest.fn().mockResolvedValue(3),
        initialize: jest.fn().mockResolvedValue(true),
        requestPermission: jest.fn().mockResolvedValue(ALL_GRANTED),
      }));
      const service = loadService();
      await expect(service.requestHealthPermissionsWithStatus()).resolves.toEqual({
        status: 'available',
        granted: true,
        instantDenial: false,
      });
    });

    it('retourne granted false (sans erreur) quand les permissions sont refusées', async () => {
      jest.doMock('react-native-health-connect', () => ({
        SdkAvailabilityStatus: SDK,
        getSdkStatus: jest.fn().mockResolvedValue(3),
        initialize: jest.fn().mockResolvedValue(true),
        requestPermission: jest.fn().mockResolvedValue([]),
      }));
      const service = loadService();
      await expect(service.requestHealthPermissionsWithStatus()).resolves.toEqual({
        status: 'available',
        granted: false,
        instantDenial: true,
      });
    });

    it("capture le message d'erreur quand requestPermission rejette", async () => {
      jest.doMock('react-native-health-connect', () => ({
        SdkAvailabilityStatus: SDK,
        getSdkStatus: jest.fn().mockResolvedValue(3),
        initialize: jest.fn().mockResolvedValue(true),
        requestPermission: jest.fn().mockRejectedValue(new Error('activity not found')),
      }));
      const service = loadService();
      await expect(service.requestHealthPermissionsWithStatus()).resolves.toEqual({
        status: 'available',
        granted: false,
        error: 'activity not found',
      });
    });
  });

  describe('openHealthConnectSettingsSafe', () => {
    it('retourne false quand le module natif est absent', () => {
      const service = loadService();
      expect(service.openHealthConnectSettingsSafe()).toBe(false);
    });

    it('ouvre les réglages quand le module répond', () => {
      const openHealthConnectSettings = jest.fn();
      jest.doMock('react-native-health-connect', () => ({ openHealthConnectSettings }));
      const service = loadService();
      expect(service.openHealthConnectSettingsSafe()).toBe(true);
      expect(openHealthConnectSettings).toHaveBeenCalledTimes(1);
    });

    it('retourne false si l’ouverture échoue', () => {
      jest.doMock('react-native-health-connect', () => ({
        openHealthConnectSettings: jest.fn(() => {
          throw new Error('no activity');
        }),
      }));
      const service = loadService();
      expect(service.openHealthConnectSettingsSafe()).toBe(false);
    });
  });
});

describe('healthConnect — poids (permission optionnelle)', () => {
  let warnSpy: jest.SpiedFunction<typeof console.warn>;

  beforeEach(() => {
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    warnSpy.mockRestore();
    jest.resetModules();
    jest.dontMock('react-native-health-connect');
  });

  /**
   * Regression : le poids est arrive apres les pas et les calories. S'il
   * rejoignait le groupe des permissions REQUISES, tous les utilisateurs deja
   * autorises basculeraient en « permission requise » et perdraient
   * l'affichage des pas jusqu'a une nouvelle autorisation.
   */
  it('ne degrade PAS les permissions requises quand le poids est refuse', async () => {
    jest.doMock('react-native-health-connect', () => ({
      initialize: jest.fn().mockResolvedValue(true),
      getGrantedPermissions: jest.fn().mockResolvedValue([
        { accessType: 'read', recordType: 'ActiveCaloriesBurned' },
        { accessType: 'read', recordType: 'TotalCaloriesBurned' },
        { accessType: 'read', recordType: 'Steps' },
      ]),
    }));
    const service = loadService();

    await expect(service.hasHealthPermissions()).resolves.toBe(true);
    await expect(service.hasWeightPermission()).resolves.toBe(false);
  });

  /**
   * `[].every(...)` vaut true. Sans garde explicite, retirer le poids du
   * groupe optionnel ferait repondre « autorise » a `hasWeightPermission()`
   * alors que la permission n'est meme pas declaree — et l'app tenterait une
   * lecture vouee a l'echec a chaque affichage.
   */
  it('repond false tant que le poids n est pas dans le groupe optionnel', async () => {
    jest.doMock('react-native-health-connect', () => ({
      initialize: jest.fn().mockResolvedValue(true),
      getGrantedPermissions: jest
        .fn()
        .mockResolvedValue([{ accessType: 'read', recordType: 'Weight' }]),
    }));
    const service = loadService();

    await expect(service.hasWeightPermission()).resolves.toBe(false);
  });

  /**
   * Regression : demander une permission ABSENTE du manifeste peut faire
   * rejeter la feuille Health Connect entiere, donc faire perdre les pas et
   * les calories qui fonctionnent. Tant que READ_WEIGHT n'est pas declaree
   * (declaration Google Play non remplie), elle ne doit pas etre demandee.
   */
  it('ne demande PAS le poids tant que la permission n est pas declaree', async () => {
    const requestPermission = jest.fn().mockResolvedValue([]);
    jest.doMock('react-native-health-connect', () => ({
      SdkAvailabilityStatus: { SDK_AVAILABLE: 3 },
      getSdkStatus: jest.fn().mockResolvedValue(3),
      initialize: jest.fn().mockResolvedValue(true),
      requestPermission,
    }));
    const service = loadService();

    await service.requestHealthPermissionsWithStatus();

    const requested = requestPermission.mock.calls[0][0];
    expect(requested).not.toContainEqual({ accessType: 'read', recordType: 'Weight' });
    expect(requested).toHaveLength(3);
  });

  it('retient le releve le plus recent, quel que soit l ordre rendu', async () => {
    const readRecords = jest.fn().mockResolvedValue({
      records: [
        { time: '2026-08-20T09:00:00.000Z', weight: { inKilograms: 80.2 } },
        { time: '2026-08-27T07:12:00.000Z', weight: { inKilograms: 78.44 } },
        { time: '2026-08-25T08:00:00.000Z', weight: { inKilograms: 79.1 } },
      ],
    });
    jest.doMock('react-native-health-connect', () => ({
      initialize: jest.fn().mockResolvedValue(true),
      readRecords,
    }));
    const service = loadService();

    await expect(service.readLatestWeight()).resolves.toEqual({
      weightKg: 78.4,
      time: '2026-08-27T07:12:00.000Z',
    });

    // La fenetre de lecture n'est PAS celle du jour : on ne se pese pas
    // tous les jours, il faut remonter 90 jours en arriere.
    const [recordType, options] = readRecords.mock.calls[0];
    expect(recordType).toBe('Weight');
    const start = new Date(options.timeRangeFilter.startTime);
    const end = new Date(options.timeRangeFilter.endTime);
    const days = Math.round((end.getTime() - start.getTime()) / 86_400_000);
    expect(days).toBe(90);
  });

  it('retourne null quand aucun poids n a ete enregistre', async () => {
    jest.doMock('react-native-health-connect', () => ({
      initialize: jest.fn().mockResolvedValue(true),
      readRecords: jest.fn().mockResolvedValue({ records: [] }),
    }));
    const service = loadService();

    await expect(service.readLatestWeight()).resolves.toBeNull();
  });

  it('degrade proprement quand le module natif est absent', async () => {
    const service = loadService();
    await expect(service.hasWeightPermission()).resolves.toBe(false);
    await expect(service.readLatestWeight()).resolves.toBeNull();
  });
});

describe('healthConnect — lecture en arriere-plan non declaree (1.39.4, vc 61)', () => {
  afterEach(() => {
    jest.resetModules();
    jest.dontMock('react-native-health-connect');
  });

  /**
   * Regression : READ_HEALTH_DATA_IN_BACKGROUND a ete retiree du manifeste
   * apres deux refus de Google Play. La demander quand meme pourrait faire
   * rejeter la feuille Health Connect ; l'afficher comme « refusee » serait
   * un etat que l'utilisateur ne peut pas corriger.
   */
  it('ne demande jamais la permission et ne la rapporte pas', async () => {
    const requestPermission = jest.fn().mockResolvedValue([
      { accessType: 'read', recordType: 'BackgroundAccessPermission' },
    ]);
    jest.doMock('react-native-health-connect', () => ({
      SdkAvailabilityStatus: { SDK_AVAILABLE: 3 },
      getSdkStatus: jest.fn().mockResolvedValue(3),
      initialize: jest.fn().mockResolvedValue(true),
      requestPermission,
      getGrantedPermissions: jest.fn().mockResolvedValue([
        ...ALL_GRANTED,
        { accessType: 'read', recordType: 'BackgroundAccessPermission' },
      ]),
    }));
    const service = loadService();

    expect(service.BACKGROUND_READ_DECLARED).toBe(false);
    await expect(service.requestBackgroundReadPermission()).resolves.toBe(false);
    expect(requestPermission).not.toHaveBeenCalled();

    const diagnostics = await service.getHealthConnectDiagnostics();
    expect(diagnostics).toMatchObject({ connected: true, background: false, backgroundSupported: false });
  });

  it('la feuille de connexion ne contient que les trois permissions declarees', async () => {
    const requestPermission = jest.fn().mockResolvedValue([]);
    jest.doMock('react-native-health-connect', () => ({
      SdkAvailabilityStatus: { SDK_AVAILABLE: 3 },
      getSdkStatus: jest.fn().mockResolvedValue(3),
      initialize: jest.fn().mockResolvedValue(true),
      requestPermission,
    }));
    const service = loadService();

    await service.requestHealthPermissionsWithStatus();

    expect(requestPermission.mock.calls[0][0]).not.toContainEqual({
      accessType: 'read',
      recordType: 'BackgroundAccessPermission',
    });
  });
});

describe('healthConnect — historique quotidien (A01/A02)', () => {
  afterEach(() => {
    jest.resetModules();
    jest.dontMock('react-native-health-connect');
  });

  function mockAggregates(byType: Record<string, unknown[]>) {
    const aggregateGroupByPeriod = jest.fn(
      ({ recordType }: { recordType: string; timeRangeSlicer?: unknown }) =>
        Promise.resolve(byType[recordType] ?? [])
    );
    jest.doMock('react-native-health-connect', () => ({
      initialize: jest.fn().mockResolvedValue(true),
      aggregateGroupByPeriod,
    }));
    return aggregateGroupByPeriod;
  }

  it('regroupe pas et calories par jour LOCAL', async () => {
    mockAggregates({
      Steps: [{ startTime: '2026-09-20T00:00', endTime: '2026-09-21T00:00', result: { COUNT_TOTAL: 8421 } }],
      ActiveCaloriesBurned: [
        { startTime: '2026-09-20T00:00', endTime: '2026-09-21T00:00', result: { ACTIVE_CALORIES_TOTAL: { inKilocalories: 412.6 } } },
      ],
      TotalCaloriesBurned: [],
    });
    const service = loadService();

    const history = await service.readDailyHealthHistory('2026-09-20', '2026-09-20');

    expect(history?.get('2026-09-20')).toEqual({ steps: 8421, activeKcal: 413, totalKcal: null });
  });

  /**
   * Health Connect renvoie un compartiment a 0 pour un jour sans donnee. Le
   * traiter comme « 0 pas » compterait ce jour comme mesure dans les moyennes.
   */
  it('traite un zero comme une absence de donnee', async () => {
    mockAggregates({
      Steps: [{ startTime: '2026-09-19T00:00', endTime: '2026-09-20T00:00', result: { COUNT_TOTAL: 0 } }],
      ActiveCaloriesBurned: [],
      TotalCaloriesBurned: [],
    });
    const service = loadService();

    const history = await service.readDailyHealthHistory('2026-09-19', '2026-09-19');

    expect(history?.has('2026-09-19')).toBe(false);
  });

  it('demande un decoupage par jour', async () => {
    const aggregate = mockAggregates({ Steps: [], ActiveCaloriesBurned: [], TotalCaloriesBurned: [] });
    const service = loadService();

    await service.readDailyHealthHistory('2026-09-01', '2026-09-20');

    expect(aggregate).toHaveBeenCalledTimes(3);
    expect(aggregate.mock.calls[0][0].timeRangeSlicer).toEqual({ period: 'DAYS', length: 1 });
  });

  it('degrade proprement sans module natif', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const service = loadService();
    await expect(service.readDailyHealthHistory('2026-09-01', '2026-09-20')).resolves.toBeNull();
  });

  /**
   * RÉGRESSION (signalée sur la 1.35, présente depuis la 1.30) : la
   * bibliothèque 3.5.3 envoie les calories avec une plage en instants, que
   * Health Connect refuse pour un regroupement par période. Le rejet des
   * calories faisait échouer les TROIS lectures : historique des pas vide
   * alors que l'accueil affichait les pas du jour.
   */
  it('garde les pas quand la lecture des calories est refusée', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const refused = new Error('IllegalArgumentException: period aggregation requires a local time range');
    const aggregateGroupByPeriod = jest.fn(({ recordType }: { recordType: string }) =>
      recordType === 'Steps'
        ? Promise.resolve([{ startTime: '2026-10-17T00:00', endTime: '2026-10-18T00:00', result: { COUNT_TOTAL: 6120 } }])
        : Promise.reject(refused)
    );
    jest.doMock('react-native-health-connect', () => ({
      initialize: jest.fn().mockResolvedValue(true),
      aggregateGroupByPeriod,
    }));
    const service = loadService();

    const history = await service.readDailyHealthHistory('2026-10-17', '2026-10-17');

    expect(history?.get('2026-10-17')).toEqual({ steps: 6120, activeKcal: null, totalKcal: null });
  });

  it('reste null quand les trois lectures sont refusées', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.doMock('react-native-health-connect', () => ({
      initialize: jest.fn().mockResolvedValue(true),
      aggregateGroupByPeriod: jest.fn(() => Promise.reject(new Error('refus'))),
    }));
    const service = loadService();

    await expect(service.readDailyHealthHistory('2026-10-17', '2026-10-17')).resolves.toBeNull();
  });
});
