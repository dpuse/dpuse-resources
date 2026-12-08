// External Dependencies
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import type { Faker } from '@faker-js/faker';
import { faker as fakerEs } from '@faker-js/faker/locale/es';
import { faker as fakerEsMx } from '@faker-js/faker/locale/es_MX';
import { faker as fakerEnGb } from '@faker-js/faker/locale/en_GB';
import { faker as fakerEnUs } from '@faker-js/faker/locale/en_US';
import { faker as fakerEnIe } from '@faker-js/faker/locale/en_IE';
import { faker as fakerEnIn } from '@faker-js/faker/locale/en_IN';
import { faker as fakerEnAu } from '@faker-js/faker/locale/en_AU';
import { faker as fakerEnZa } from '@faker-js/faker/locale/en_ZA';
import { faker as fakerFr } from '@faker-js/faker/locale/fr';
import { faker as fakerDe } from '@faker-js/faker/locale/de';
import { faker as fakerIt } from '@faker-js/faker/locale/it';
import { faker as fakerPtPt } from '@faker-js/faker/locale/pt_PT';
import { faker as fakerPtBr } from '@faker-js/faker/locale/pt_BR';
import { faker as fakerNl } from '@faker-js/faker/locale/nl';
import { faker as fakerJa } from '@faker-js/faker/locale/ja';
import { faker as fakerAr } from '@faker-js/faker/locale/ar';
import { faker as fakerZhCn } from '@faker-js/faker/locale/zh_CN';

// Types ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

type GenderId = 'female' | 'male';

type EthnicBackgroundId = 'black' | 'eastAsian' | 'hispanicLatino' | 'indigenous' | 'middleEastern' | 'mixed' | 'southAsian' | 'southeastAsian' | 'white';

interface Location {
    city: string;
    country: string;
    ethnicities: [number, EthnicBackgroundId][];
    id: string;
    locales: [number, string][];
    sizeWeight: number;
}

interface MonthEntry {
    index: number;
    maxDay: number | undefined;
    month: number;
    year: number;
}

interface ActivePerson {
    ageAtHireYears: number;
    personId: string;
    hireMonthIndex: number;
    locationId: string;
}

interface EmploymentRow {
    personId: string;
    employerId: string;
    employmentId: string;
    hireDate: string;
    terminationDate: string;
}

type ComplexityId = 'complex' | 'simple' | 'standard';

type CustomerSizeTier = 'large' | 'medium' | 'small';

type SeverityId = 'critical' | 'high' | 'low' | 'medium';

interface Product {
    complexityId: ComplexityId;
    familyId: string;
    id: string;
    launchDate: string;
    name: string;
    unitPrice: number;
}

interface Course {
    durationHours: number;
    familyId: string; // Empty for a course that is not about one product family.
    id: string;
    name: string;
    validityMonths: number | undefined;
}

interface Certification {
    completionDate: string;
    score: number;
}

interface Engineer {
    certificationsByFamilyId: Map<string, Certification[]>; // Each family's certifications, oldest first.
    hireDate: string;
    locationId: string;
    personId: string;
    skill: number; // Added to the chance of a first-visit fix, so engineers differ whatever their training.
    terminationDate: string;
}

interface Customer {
    goodwill: number; // Scales how often the customer orders. Good service raises it and poor service lowers it.
    id: string;
    industryId: string;
    locationId: string;
    name: string;
    organisationId: string;
    sizeTier: CustomerSizeTier;
    startDate: string;
    unitsByProductId: Map<string, number>; // The units the customer has bought, which are what can go wrong.
}

interface PendingServiceCall {
    customer: Customer;
    key: string;
    openedDate: string;
    previousKey: string; // The call whose fault has come back. Empty for a new fault.
    product: Product;
    repeatDepth: number; // 0 for a new fault, 1 for a call about the same fault coming back, and so on.
}

interface TrainingRecordRow {
    completionDate: string;
    courseId: string;
    expiryDate: string;
    personId: string;
    score: number;
}

interface OrderRow {
    customerId: string;
    key: string;
    orderDate: string;
    productId: string;
    quantity: number;
    unitPrice: number;
}

interface ServiceCallRow {
    customerId: string;
    key: string;
    openedDate: string;
    personId: string;
    previousKey: string;
    productId: string;
    resolvedDate: string;
    satisfactionScore: string;
    severityId: SeverityId;
    visitCount: string;
}

// Constants ───────────────────────────────────────────────────────────────────────────────────────────────────────────

const START_YEAR = 2016;
const START_MONTH = 0; // January
const START_HEADCOUNT = 10;
const FINAL_TARGET = 17_500;
const ANNUAL_ATTRITION_RATE = 0.13;
const NOISE_STEP = 0.03;
const MAX_NOISE = 0.1;
const GROWTH_STEEPNESS = 6.5;
const GROWTH_INFLECTION = 0.58;
const EMPLOYER_ID = 'O001';

const APPLICATION_DIRECTORY = './public/application';
const WORKFORCE_DIRECTORY = './public/application/HR/Workforce';
const ORGANISATIONS_FILE = './public/application/organisations.csv';
const LEARNING_DIRECTORY = './public/application/HR/Learning';
const CRM_DIRECTORY = './public/application/CRM';
const ERP_DIRECTORY = './public/application/ERP';

// The company sells warehouse equipment and services it. Its customers, their orders, the service calls about what
// they bought and the training of the engineers who attend are generated together, month by month, so that training
// improves service and service changes what customers order next.
const CUSTOMER_COUNT = 900; // With the employer, organisation ids stay within the three digits of 'O001'.
const ENGINEER_SHARE = 0.01; // The share of people hired as service engineers.
const CERTIFICATION_VALIDITY_MONTHS = 24;
const MAX_REPEAT_DEPTH = 2;
const MAX_MONTHLY_FAULTS = 12; // For one customer, however much equipment it has.
const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

const BASE_FIRST_VISIT_FIX_RATES: Record<ComplexityId, number> = { complex: 0.5, simple: 0.8, standard: 0.66 };
const CERTIFICATION_FIX_BOOSTS: Record<ComplexityId, number> = { complex: 0.22, simple: 0.05, standard: 0.13 }; // Training matters most on complex products.
const UNCERTIFIED_REPEAT_RATES: Record<ComplexityId, number> = { complex: 0.09, simple: 0.02, standard: 0.05 };
const MONTHLY_FAULT_RATES: Record<ComplexityId, number> = { complex: 0.015, simple: 0.002, standard: 0.005 }; // For each unit a customer has.
const MONTHLY_ORDER_RATES: Record<CustomerSizeTier, number> = { large: 0.8, medium: 0.4, small: 0.18 };
const PRICE_DISCOUNTS: Record<CustomerSizeTier, number> = { large: 0.12, medium: 0.05, small: 0 };
const SEVERITY_FIX_PENALTIES: Record<SeverityId, number> = { critical: 0.09, high: 0.05, low: 0, medium: 0.02 };
const SEVERITY_MAX_RESOLUTION_DAYS: Record<SeverityId, number> = { critical: 1, high: 3, low: 10, medium: 6 }; // For a call fixed on the first visit.
const FILE_STORE_APPLICATION_DIRECTORY = './public/fileStore/Application'; // A copy of the application data, so it can also be opened as files.

// Data ────────────────────────────────────────────────────────────────────────────────────────────────────────────────

const localesByKey: Record<string, Faker> = {
    ar: fakerAr,
    de: fakerDe,
    en_AU: fakerEnAu,
    en_GB: fakerEnGb,
    en_IE: fakerEnIe,
    en_IN: fakerEnIn,
    en_US: fakerEnUs,
    en_ZA: fakerEnZa,
    es: fakerEs,
    es_MX: fakerEsMx,
    fr: fakerFr,
    it: fakerIt,
    ja: fakerJa,
    nl: fakerNl,
    pt_BR: fakerPtBr,
    pt_PT: fakerPtPt,
    zh_CN: fakerZhCn
};

const locations: Location[] = [
    {
        id: 'L01',
        city: 'Madrid',
        country: 'Spain',
        sizeWeight: 30,
        locales: [
            [9, 'es'],
            [1, 'en_GB']
        ],
        ethnicities: [
            [72, 'white'],
            [12, 'hispanicLatino'],
            [4, 'black'],
            [4, 'middleEastern'],
            [2, 'southAsian'],
            [2, 'eastAsian'],
            [2, 'mixed'],
            [1, 'southeastAsian'],
            [1, 'indigenous']
        ]
    },
    {
        id: 'L02',
        city: 'Barcelona',
        country: 'Spain',
        sizeWeight: 7,
        locales: [
            [9, 'es'],
            [1, 'fr']
        ],
        ethnicities: [
            [68, 'white'],
            [13, 'hispanicLatino'],
            [5, 'black'],
            [4, 'middleEastern'],
            [3, 'mixed'],
            [3, 'southAsian'],
            [2, 'eastAsian'],
            [1, 'southeastAsian'],
            [1, 'indigenous']
        ]
    },
    {
        id: 'L03',
        city: 'London',
        country: 'United Kingdom',
        sizeWeight: 9,
        locales: [
            [8, 'en_GB'],
            [1, 'en_IN'],
            [1, 'zh_CN']
        ],
        ethnicities: [
            [55, 'white'],
            [15, 'southAsian'],
            [10, 'black'],
            [6, 'eastAsian'],
            [6, 'mixed'],
            [5, 'middleEastern'],
            [1, 'hispanicLatino'],
            [1, 'southeastAsian'],
            [1, 'indigenous']
        ]
    },
    {
        id: 'L04',
        city: 'Paris',
        country: 'France',
        sizeWeight: 5,
        locales: [
            [8, 'fr'],
            [1, 'ar'],
            [1, 'en_GB']
        ],
        ethnicities: [
            [65, 'white'],
            [12, 'black'],
            [8, 'middleEastern'],
            [5, 'mixed'],
            [3, 'southAsian'],
            [3, 'eastAsian'],
            [2, 'southeastAsian'],
            [1, 'hispanicLatino'],
            [1, 'indigenous']
        ]
    },
    {
        id: 'L05',
        city: 'Berlin',
        country: 'Germany',
        sizeWeight: 5,
        locales: [
            [8, 'de'],
            [1, 'ar'],
            [1, 'en_GB']
        ],
        ethnicities: [
            [68, 'white'],
            [10, 'middleEastern'],
            [6, 'mixed'],
            [5, 'eastAsian'],
            [4, 'black'],
            [3, 'southAsian'],
            [2, 'southeastAsian'],
            [1, 'hispanicLatino'],
            [1, 'indigenous']
        ]
    },
    {
        id: 'L06',
        city: 'Milan',
        country: 'Italy',
        sizeWeight: 4,
        locales: [
            [85, 'it'],
            [15, 'en_GB']
        ],
        ethnicities: [
            [80, 'white'],
            [5, 'black'],
            [4, 'middleEastern'],
            [3, 'southAsian'],
            [3, 'mixed'],
            [2, 'eastAsian'],
            [1, 'hispanicLatino'],
            [1, 'southeastAsian'],
            [1, 'indigenous']
        ]
    },
    {
        id: 'L07',
        city: 'Lisbon',
        country: 'Portugal',
        sizeWeight: 3,
        locales: [
            [85, 'pt_PT'],
            [15, 'en_GB']
        ],
        ethnicities: [
            [70, 'white'],
            [10, 'black'],
            [8, 'mixed'],
            [5, 'hispanicLatino'],
            [3, 'southAsian'],
            [1, 'eastAsian'],
            [1, 'middleEastern'],
            [1, 'southeastAsian'],
            [1, 'indigenous']
        ]
    },
    {
        id: 'L08',
        city: 'Amsterdam',
        country: 'Netherlands',
        sizeWeight: 3,
        locales: [
            [8, 'nl'],
            [2, 'en_GB']
        ],
        ethnicities: [
            [65, 'white'],
            [8, 'black'],
            [6, 'southeastAsian'],
            [6, 'mixed'],
            [5, 'southAsian'],
            [5, 'middleEastern'],
            [3, 'eastAsian'],
            [1, 'hispanicLatino'],
            [1, 'indigenous']
        ]
    },
    {
        id: 'L09',
        city: 'Dublin',
        country: 'Ireland',
        sizeWeight: 2,
        locales: [[1, 'en_IE']],
        ethnicities: [
            [75, 'white'],
            [6, 'southAsian'],
            [5, 'black'],
            [5, 'eastAsian'],
            [5, 'mixed'],
            [2, 'middleEastern'],
            [1, 'hispanicLatino'],
            [1, 'southeastAsian']
        ]
    },
    {
        id: 'L10',
        city: 'New York',
        country: 'United States',
        sizeWeight: 8,
        locales: [
            [7, 'en_US'],
            [2, 'es_MX'],
            [1, 'zh_CN'],
            [1, 'en_IN']
        ],
        ethnicities: [
            [42, 'white'],
            [20, 'hispanicLatino'],
            [16, 'black'],
            [8, 'eastAsian'],
            [6, 'southAsian'],
            [3, 'mixed'],
            [2, 'middleEastern'],
            [2, 'southeastAsian'],
            [1, 'indigenous']
        ]
    },
    {
        id: 'L11',
        city: 'Mexico City',
        country: 'Mexico',
        sizeWeight: 6,
        locales: [
            [19, 'es_MX'],
            [1, 'en_US']
        ],
        ethnicities: [
            [75, 'hispanicLatino'],
            [12, 'indigenous'],
            [8, 'white'],
            [3, 'mixed'],
            [2, 'black']
        ]
    },
    {
        id: 'L12',
        city: 'São Paulo',
        country: 'Brazil',
        sizeWeight: 5,
        locales: [
            [19, 'pt_BR'],
            [1, 'en_US']
        ],
        ethnicities: [
            [45, 'white'],
            [20, 'mixed'],
            [12, 'black'],
            [10, 'hispanicLatino'],
            [5, 'indigenous'],
            [3, 'eastAsian'],
            [2, 'middleEastern'],
            [2, 'southeastAsian'],
            [1, 'southAsian']
        ]
    },
    {
        id: 'L13',
        city: 'Bogotá',
        country: 'Colombia',
        sizeWeight: 3,
        locales: [[1, 'es']],
        ethnicities: [
            [70, 'hispanicLatino'],
            [15, 'mixed'],
            [8, 'white'],
            [5, 'indigenous'],
            [2, 'black']
        ]
    },
    {
        id: 'L14',
        city: 'Buenos Aires',
        country: 'Argentina',
        sizeWeight: 2,
        locales: [[1, 'es']],
        ethnicities: [
            [55, 'white'],
            [30, 'hispanicLatino'],
            [8, 'mixed'],
            [4, 'indigenous'],
            [3, 'middleEastern']
        ]
    },
    {
        id: 'L15',
        city: 'Singapore',
        country: 'Singapore',
        sizeWeight: 5,
        locales: [
            [4, 'en_US'],
            [4, 'zh_CN'],
            [2, 'en_IN']
        ],
        ethnicities: [
            [55, 'eastAsian'],
            [20, 'southeastAsian'],
            [15, 'southAsian'],
            [6, 'white'],
            [3, 'mixed'],
            [1, 'middleEastern']
        ]
    },
    {
        id: 'L16',
        city: 'Tokyo',
        country: 'Japan',
        sizeWeight: 3,
        locales: [
            [92, 'ja'],
            [8, 'en_US']
        ],
        ethnicities: [
            [90, 'eastAsian'],
            [3, 'white'],
            [2, 'southeastAsian'],
            [2, 'southAsian'],
            [2, 'mixed'],
            [1, 'middleEastern']
        ]
    },
    {
        id: 'L17',
        city: 'Mumbai',
        country: 'India',
        sizeWeight: 4,
        locales: [
            [9, 'en_IN'],
            [1, 'en_US']
        ],
        ethnicities: [
            [90, 'southAsian'],
            [3, 'mixed'],
            [2, 'white'],
            [2, 'middleEastern'],
            [2, 'eastAsian'],
            [1, 'southeastAsian']
        ]
    },
    {
        id: 'L18',
        city: 'Sydney',
        country: 'Australia',
        sizeWeight: 2,
        locales: [
            [75, 'en_AU'],
            [15, 'zh_CN'],
            [10, 'en_IN']
        ],
        ethnicities: [
            [60, 'white'],
            [12, 'eastAsian'],
            [8, 'southAsian'],
            [6, 'mixed'],
            [5, 'southeastAsian'],
            [5, 'indigenous'],
            [4, 'middleEastern']
        ]
    },
    {
        id: 'L19',
        city: 'Dubai',
        country: 'United Arab Emirates',
        sizeWeight: 3,
        locales: [
            [35, 'ar'],
            [45, 'en_IN'],
            [20, 'en_US']
        ],
        ethnicities: [
            [45, 'southAsian'],
            [25, 'middleEastern'],
            [10, 'southeastAsian'],
            [10, 'white'],
            [5, 'eastAsian'],
            [3, 'black'],
            [2, 'mixed']
        ]
    },
    {
        id: 'L20',
        city: 'Johannesburg',
        country: 'South Africa',
        sizeWeight: 2,
        locales: [[1, 'en_ZA']],
        ethnicities: [
            [65, 'black'],
            [20, 'white'],
            [8, 'mixed'],
            [5, 'southAsian'],
            [2, 'eastAsian']
        ]
    }
];

for (const location of locations) {
    location.locales = normalizeWeights(location.locales);
    location.ethnicities = normalizeWeights(location.ethnicities);
}

const productFamilyLabels: Record<string, string> = {
    conveyors: 'Conveyor',
    labelPrinters: 'Label Printer',
    scanners: 'Scanner',
    sensors: 'Sensor',
    sortingRobots: 'Sorting Robot',
    storageSystems: 'Storage System'
};

// Each product's name, family, complexity, list price in euros and launch date.
const products: Product[] = (
    [
        ['Handheld Scanner H2', 'scanners', 'simple', 420, '2016-01-01'],
        ['Handheld Scanner H4', 'scanners', 'simple', 560, '2020-03-01'],
        ['Pallet Scanner PX-200', 'scanners', 'standard', 1450, '2016-01-01'],
        ['Pallet Scanner PX-400', 'scanners', 'standard', 1890, '2021-06-01'],
        ['Tunnel Scanner T8', 'scanners', 'complex', 9800, '2018-04-01'],
        ['Cold-Store Sensor RF-110', 'sensors', 'simple', 320, '2016-01-01'],
        ['Cold-Store Sensor RF-210', 'sensors', 'simple', 390, '2021-02-01'],
        ['Dock Door Sensor D5', 'sensors', 'simple', 240, '2017-05-01'],
        ['Load Sensor LS-30', 'sensors', 'standard', 780, '2019-09-01'],
        ['Label Printer LP-50', 'labelPrinters', 'simple', 650, '2016-01-01'],
        ['Label Printer LP-80', 'labelPrinters', 'standard', 1150, '2019-01-01'],
        ['Print and Apply Unit PA-300', 'labelPrinters', 'complex', 7400, '2020-10-01'],
        ['Belt Conveyor BC-10', 'conveyors', 'standard', 5200, '2016-01-01'],
        ['Roller Conveyor RC-20', 'conveyors', 'standard', 4300, '2017-02-01'],
        ['Incline Conveyor IC-15', 'conveyors', 'standard', 6900, '2019-06-01'],
        ['Spiral Conveyor SC-40', 'conveyors', 'complex', 18_500, '2021-09-01'],
        ['Sorting Robot SR-1', 'sortingRobots', 'complex', 24_000, '2018-01-01'],
        ['Sorting Robot SR-2', 'sortingRobots', 'complex', 31_000, '2022-05-01'],
        ['Picking Arm PK-6', 'sortingRobots', 'complex', 42_000, '2021-03-01'],
        ['Vertical Lift VL-12', 'storageSystems', 'complex', 38_000, '2017-08-01'],
        ['Mobile Shelf MS-7', 'storageSystems', 'standard', 8600, '2018-11-01'],
        ['Shuttle Rack SH-100', 'storageSystems', 'complex', 56_000, '2019-04-01']
    ] as [string, string, ComplexityId, number, string][]
).map(([name, familyId, complexityId, unitPrice, launchDate], index) => ({ complexityId, familyId, id: `PR${String(index + 1).padStart(3, '0')}`, launchDate, name, unitPrice }));

// Service Fundamentals is for every new engineer. Each product family then has a certification, which lasts two years.
const courses: Course[] = [
    { durationHours: 16, familyId: '', id: 'CR01', name: 'Service Fundamentals', validityMonths: undefined },
    ...Object.entries(productFamilyLabels).map(([familyId, label], index) => ({
        durationHours: products.some((product) => product.familyId === familyId && product.complexityId === 'complex') ? 40 : 24,
        familyId,
        id: `CR${String(index + 2).padStart(2, '0')}`,
        name: `${label} Certification`,
        validityMonths: CERTIFICATION_VALIDITY_MONTHS
    }))
];

const customerSizeTiersWeighted: [number, CustomerSizeTier][] = [
    [60, 'small'],
    [30, 'medium'],
    [10, 'large']
];

const industriesWeighted: [number, string][] = [
    [28, 'logistics'],
    [24, 'retail'],
    [18, 'manufacturing'],
    [14, 'foodAndDrink'],
    [9, 'pharmaceuticals'],
    [7, 'automotive']
];

const severitiesWeighted: [number, SeverityId][] = [
    [30, 'low'],
    [40, 'medium'],
    [22, 'high'],
    [8, 'critical']
];

const locationsById = new Map(locations.map((location) => [location.id, location]));
const locationsWeighted: [number, string][] = normalizeWeights(locations.map((location): [number, string] => [location.sizeWeight, location.id]));

// Processing ──────────────────────────────────────────────────────────────────────────────────────────────────────────

await generateGlobalWorkforce();

// Helpers ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

async function generateGlobalWorkforce(): Promise<void> {
    try {
        console.info('🚀 Generating global workforce sample data...');

        const now = new Date();
        const months = buildMonthEntries(now);
        const totalMonthIndex = months.length - 1;
        const noise = buildNoiseSeries(totalMonthIndex);

        function targetHeadcount(monthIndex: number): number {
            const trend = baseTrend(monthIndex, totalMonthIndex);
            const noiseAtMonth = noise[monthIndex] ?? 0;
            return trend * (1 + noiseAtMonth);
        }

        const activePeople = new Map<string, ActivePerson>();
        const employmentsById = new Map<string, EmploymentRow>();
        const locationIdByPersonId = new Map<string, string>();
        const genderByPersonId = new Map<string, GenderId>();
        const ethnicBackgroundByPersonId = new Map<string, EthnicBackgroundId>();
        const firstNameByPersonId = new Map<string, string>();
        const lastNameByPersonId = new Map<string, string>();
        const birthDateByPersonId = new Map<string, string>();

        let nextPersonSequence = 1;

        for (const monthEntry of months) {
            console.info(`⚙️ Processing ${monthEntry.year}-${String(monthEntry.month + 1).padStart(2, '0')}...`);

            // Natural attrition (resignations, dismissals, retirements) among currently active people.
            for (const state of Array.from(activePeople.values())) {
                const tenureMonths = monthEntry.index - state.hireMonthIndex;
                if (tenureMonths <= 0) continue;
                const ageYears = state.ageAtHireYears + tenureMonths / 12;
                const hazard = hazardForTenure(tenureMonths, ageYears);
                const roll = drawFloat(`attritionRoll:${state.personId}:${monthEntry.index}`, { min: 0, max: 1 });
                if (roll < hazard) {
                    terminatePerson(state.personId, monthEntry, 'terminationDay');
                }
            }

            // Reconcile active headcount with the target headcount for this month.
            const target = Math.round(targetHeadcount(monthEntry.index));
            const diff = target - activePeople.size;

            if (diff > 0) {
                for (let i = 0; i < diff; i += 1) {
                    hirePerson(monthEntry);
                }
            } else if (diff < 0) {
                const ranked = Array.from(activePeople.keys())
                    .map((personId) => ({
                        personId,
                        rank: drawFloat(`layoffRank:${personId}:${monthEntry.index}`, { min: 0, max: 1 })
                    }))
                    .sort((left, right) => left.rank - right.rank);
                for (let i = 0; i < Math.min(-diff, ranked.length); i += 1) {
                    const candidate = ranked[i];
                    if (candidate === undefined) continue;
                    terminatePerson(candidate.personId, monthEntry, 'layoffDay');
                }
            }
        }

        function hirePerson(monthEntry: MonthEntry): void {
            const sequence = nextPersonSequence;
            nextPersonSequence += 1;
            const personId = `P${String(sequence).padStart(6, '0')}`;
            const employmentId = `EM${String(sequence).padStart(7, '0')}`;

            const locationId = drawWeighted(`location:${personId}`, locationsWeighted);
            const location = locationsById.get(locationId);
            if (location === undefined) throw new Error(`Unknown location '${locationId}' assigned to '${personId}'.`);

            const gender: GenderId = drawFloat(`gender:${personId}`, { min: 0, max: 1 }) < 0.5 ? 'male' : 'female';
            const ethnicBackgroundId = drawWeighted(`ethnicity:${personId}`, location.ethnicities);
            const localeKey = drawWeighted(`locale:${personId}`, location.locales);
            const localeFaker = localesByKey[localeKey];
            if (localeFaker === undefined) throw new Error(`Unknown locale '${localeKey}' assigned to '${personId}'.`);

            const ageAtHireYears = ageAtHireYearsFor(personId);
            const hireDate = randomDateInMonth(monthEntry, personId, 'hireDay');
            const birthDate = birthDateFromHire(hireDate, ageAtHireYears);

            localeFaker.seed(drawInt(`fakerSeed:${personId}`, { min: 0, max: 2_147_483_647 }));
            const firstName = localeFaker.person.firstName(gender);
            const lastName = localeFaker.person.lastName(gender);

            locationIdByPersonId.set(personId, locationId);
            genderByPersonId.set(personId, gender);
            ethnicBackgroundByPersonId.set(personId, ethnicBackgroundId);
            firstNameByPersonId.set(personId, firstName);
            lastNameByPersonId.set(personId, lastName);
            birthDateByPersonId.set(personId, formatDate(birthDate));

            employmentsById.set(personId, {
                personId,
                employerId: EMPLOYER_ID,
                employmentId,
                hireDate: formatDate(hireDate),
                terminationDate: ''
            });

            activePeople.set(personId, { ageAtHireYears, personId, hireMonthIndex: monthEntry.index, locationId });
        }

        function terminatePerson(personId: string, monthEntry: MonthEntry, daySalt: string): void {
            const terminationDate = randomDateInMonth(monthEntry, personId, daySalt);
            const employment = employmentsById.get(personId);
            if (employment === undefined) throw new Error(`Missing employment record for '${personId}'.`);
            employment.terminationDate = formatDate(terminationDate);
            activePeople.delete(personId);
        }

        const personIds = Array.from(employmentsById.keys()).sort();

        const peopleCsv = buildCsv(
            ['personId', 'firstName', 'lastName', 'birthDate', 'genderId', 'ethnicBackgroundId', 'locationId'],
            personIds.map((personId) => [
                personId,
                firstNameByPersonId.get(personId) ?? '',
                lastNameByPersonId.get(personId) ?? '',
                birthDateByPersonId.get(personId) ?? '',
                genderByPersonId.get(personId) ?? '',
                ethnicBackgroundByPersonId.get(personId) ?? '',
                locationIdByPersonId.get(personId) ?? ''
            ])
        );

        const employmentRows = personIds.map((personId) => employmentsById.get(personId)).filter((row): row is EmploymentRow => row !== undefined);
        const employmentsCsv = buildCsv(
            ['employmentId', 'personId', 'employerId', 'hireDate', 'terminationDate'],
            employmentRows.map((row) => [row.employmentId, row.personId, row.employerId, row.hireDate, row.terminationDate])
        );

        const locationsCsv = buildCsv(
            ['locationId', 'country', 'city', 'sizeTier'],
            locations.map((location) => [location.id, location.country, location.city, sizeTierFor(location.sizeWeight)])
        );

        await fs.mkdir(WORKFORCE_DIRECTORY, { recursive: true });
        await fs.writeFile(`${APPLICATION_DIRECTORY}/people.csv`, peopleCsv, 'utf8');
        await fs.writeFile(`${WORKFORCE_DIRECTORY}/engagements.csv`, employmentsCsv, 'utf8');
        await fs.writeFile(`${APPLICATION_DIRECTORY}/locations.csv`, locationsCsv, 'utf8');

        await generateSalesAndService(now, months, employmentRows, locationIdByPersonId);
        await copyApplicationToFileStore();

        const activeCount = employmentRows.filter((row) => row.terminationDate === '').length;
        console.info(`✅ Generated ${personIds.length} people (${activeCount} currently active) across ${locations.length} locations.`);
    } catch (error) {
        console.error('❌ Error generating global workforce sample data.', error);
    }
}

function buildMonthEntries(now: Date): MonthEntry[] {
    const months: MonthEntry[] = [];
    const currentYear = now.getUTCFullYear();
    const currentMonth = now.getUTCMonth();
    const currentDay = now.getUTCDate();

    let year = START_YEAR;
    let month = START_MONTH;
    let index = 0;
    while (year < currentYear || (year === currentYear && month <= currentMonth)) {
        const isCurrentMonth = year === currentYear && month === currentMonth;
        months.push({ index, maxDay: isCurrentMonth ? currentDay : undefined, month, year });
        index += 1;
        month += 1;
        if (month > 11) {
            month = 0;
            year += 1;
        }
    }
    return months;
}

function buildNoiseSeries(totalMonthIndex: number): number[] {
    const noise: number[] = [0];
    for (let m = 1; m <= totalMonthIndex; m += 1) {
        const step = (drawFloat(`noiseStep:${m}`, { min: 0, max: 1 }) - 0.5) * 2 * NOISE_STEP;
        const previous = noise[m - 1] ?? 0;
        noise.push(clamp(previous + step, -MAX_NOISE, MAX_NOISE));
    }
    return noise;
}

function baseTrend(monthIndex: number, totalMonthIndex: number): number {
    const x = totalMonthIndex === 0 ? 1 : monthIndex / totalMonthIndex;
    const norm = logisticNorm(x, GROWTH_STEEPNESS, GROWTH_INFLECTION);
    return START_HEADCOUNT + norm * (FINAL_TARGET - START_HEADCOUNT);
}

function logisticNorm(x: number, steepness: number, inflection: number): number {
    const raw = 1 / (1 + Math.exp(-steepness * (x - inflection)));
    const at0 = 1 / (1 + Math.exp(-steepness * (0 - inflection)));
    const at1 = 1 / (1 + Math.exp(-steepness * (1 - inflection)));
    return (raw - at0) / (at1 - at0);
}

function hazardForTenure(tenureMonths: number, ageYears: number): number {
    const monthlyBase = ANNUAL_ATTRITION_RATE / 12;
    let multiplier: number;
    if (tenureMonths <= 3) multiplier = 0.4;
    else if (tenureMonths <= 12) multiplier = 1.8;
    else if (tenureMonths <= 36) multiplier = 1.1;
    else if (tenureMonths <= 84) multiplier = 0.75;
    else multiplier = 0.9;

    let hazard = monthlyBase * multiplier;
    if (ageYears >= 63) hazard += 0.02 + (ageYears - 63) * 0.03;
    return Math.min(hazard, 0.95);
}

function ageAtHireYearsFor(personId: string): number {
    const a = drawFloat(`age1:${personId}`, { min: 0, max: 1 });
    const b = drawFloat(`age2:${personId}`, { min: 0, max: 1 });
    const c = drawFloat(`age3:${personId}`, { min: 0, max: 1 });
    const triangular = (a + b + c) / 3;
    return 19 + triangular * 36;
}

function randomDateInMonth(monthEntry: MonthEntry, personId: string, salt: string): Date {
    const daysInMonth = new Date(Date.UTC(monthEntry.year, monthEntry.month + 1, 0)).getUTCDate();
    const upperDay = Math.max(1, Math.min(monthEntry.maxDay ?? daysInMonth, daysInMonth));
    const day = drawInt(`${salt}:${personId}:${monthEntry.index}`, { min: 1, max: upperDay });
    return new Date(Date.UTC(monthEntry.year, monthEntry.month, day));
}

function birthDateFromHire(hireDate: Date, ageAtHireYears: number): Date {
    const millisecondsPerYear = 365.25 * 24 * 60 * 60 * 1000;
    return new Date(hireDate.getTime() - ageAtHireYears * millisecondsPerYear);
}

function formatDate(date: Date): string {
    const year = date.getUTCFullYear();
    const month = String(date.getUTCMonth() + 1).padStart(2, '0');
    const day = String(date.getUTCDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

// The same key always draws the same value, so the generated data is repeatable. A value is taken from a hash of its key.
function drawFraction(key: string): number {
    return createHash('sha256').update(key).digest().readUIntBE(0, 6) / 2 ** 48;
}

function drawFloat(key: string, { max, min }: { max: number; min: number }): number {
    return min + drawFraction(key) * (max - min);
}

function drawInt(key: string, { max, min }: { max: number; min: number }): number {
    return min + Math.floor(drawFraction(key) * (max - min + 1));
}

// Picks a value from '[weight, value]' pairs, each in proportion to its weight.
function drawWeighted<T>(key: string, pairs: [number, T][]): T {
    const totalWeight = pairs.reduce((total, [weight]) => total + weight, 0);
    let remaining = drawFraction(key) * totalWeight;
    for (const [weight, value] of pairs) {
        remaining -= weight;
        if (remaining < 0) return value;
    }
    const lastPair = pairs.at(-1);
    if (lastPair === undefined) throw new Error(`No values to draw from for '${key}'.`);
    return lastPair[1];
}

function normalizeWeights<T>(pairs: [number, T][]): [number, T][] {
    const sum = pairs.reduce((total, [weight]) => total + weight, 0);
    return pairs.map(([weight, value]): [number, T] => [weight / sum, value]);
}

function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
}

function sizeTierFor(sizeWeight: number): 'headquarters' | 'major' | 'medium' | 'small' {
    if (sizeWeight >= 15) return 'headquarters';
    if (sizeWeight >= 6) return 'major';
    if (sizeWeight >= 3) return 'medium';
    return 'small';
}

function buildCsv(headers: string[], rows: string[][]): string {
    const lines = [headers, ...rows].map((row) => row.map(quoteCsvValue).join(','));
    return `${lines.join('\n')}\n`;
}

function quoteCsvValue(value: string): string {
    return `"${value.replace(/"/g, '""')}"`;
}

// Replaces the file store copy rather than writing over it, so a file removed from the application data goes from the copy too.
async function copyApplicationToFileStore(): Promise<void> {
    await fs.rm(FILE_STORE_APPLICATION_DIRECTORY, { force: true, recursive: true });
    await fs.cp(APPLICATION_DIRECTORY, FILE_STORE_APPLICATION_DIRECTORY, { recursive: true });
}

// Writes the employer and every customer, because a customer is an organisation too.
async function writeOrganisations(customers: Customer[]): Promise<void> {
    const rows = [[EMPLOYER_ID, 'Vilanova Global Group, S.A.'], ...customers.map((customer) => [customer.organisationId, customer.name])];
    await fs.writeFile(ORGANISATIONS_FILE, buildCsv(['organisationId', 'name'], rows), 'utf8');
}

// Generates the customers, their orders and service calls, and the service engineers' training, from the people already
// hired. Each month runs in the order things happen: faults in what customers already have, the calls about them, then
// new orders. A customer's orders therefore follow from the service it has had.
async function generateSalesAndService(now: Date, months: MonthEntry[], employmentRows: EmploymentRow[], locationIdByPersonId: Map<string, string>): Promise<void> {
    const today = formatDate(now);
    const engineers = buildEngineers(employmentRows, locationIdByPersonId);
    const trainingRecords = buildTrainingRecords(engineers, today);
    const newCustomerCounts = buildNewCustomerCounts(months.length);

    const customers: Customer[] = [];
    const customerNames = new Set<string>();
    const orders: OrderRow[] = [];
    const serviceCalls: ServiceCallRow[] = [];
    const pendingServiceCallsByMonthIndex = new Map<number, PendingServiceCall[]>(); // Calls about a fault that comes back in a later month.

    for (const monthEntry of months) {
        const existingCustomers = [...customers];

        const monthServiceCalls = pendingServiceCallsByMonthIndex.get(monthEntry.index) ?? [];
        for (const customer of existingCustomers) {
            customer.goodwill += (1 - customer.goodwill) * 0.02; // Good and bad service are both forgotten in time.
            monthServiceCalls.push(...drawFaults(customer, monthEntry));
        }
        // The list grows as it is read, because a fault can come back within the month.
        for (let i = 0; i < monthServiceCalls.length; i += 1) {
            const serviceCall = monthServiceCalls[i];
            if (serviceCall === undefined) continue;
            const repeatServiceCall = attendServiceCall(serviceCall, engineers, today, serviceCalls);
            if (repeatServiceCall === undefined) continue;
            const repeatMonthIndex = monthIndexFor(repeatServiceCall.openedDate);
            if (repeatMonthIndex === monthEntry.index) monthServiceCalls.push(repeatServiceCall);
            else pendingServiceCallsByMonthIndex.set(repeatMonthIndex, [...(pendingServiceCallsByMonthIndex.get(repeatMonthIndex) ?? []), repeatServiceCall]);
        }

        for (const customer of existingCustomers) {
            const orderCount = drawPoisson(`orderCount:${customer.id}:${monthEntry.index}`, MONTHLY_ORDER_RATES[customer.sizeTier] * customer.goodwill ** 2);
            for (let i = 0; i < orderCount; i += 1) {
                const key = `${customer.id}:${monthEntry.index}:${i}`;
                orders.push(placeOrder(customer, key, formatDate(randomDateInMonth(monthEntry, key, 'orderDay'))));
            }
        }

        // A customer starts with its first order.
        for (let i = 0; i < (newCustomerCounts[monthEntry.index] ?? 0); i += 1) {
            const customer = buildCustomer(customers.length + 1, monthEntry, customerNames);
            customers.push(customer);
            orders.push(placeOrder(customer, `${customer.id}:first`, customer.startDate));
        }
    }

    orders.sort((left, right) => compareText(left.orderDate, right.orderDate) || compareText(left.key, right.key));
    serviceCalls.sort((left, right) => compareText(left.openedDate, right.openedDate) || compareText(left.key, right.key));

    const productsCsv = buildCsv(
        ['productId', 'name', 'productFamilyId', 'complexityId', 'unitPrice', 'launchDate'],
        products.map((product) => [product.id, product.name, product.familyId, product.complexityId, product.unitPrice.toFixed(2), product.launchDate])
    );
    const ordersCsv = buildCsv(
        ['orderId', 'customerId', 'productId', 'quantity', 'unitPrice', 'orderDate'],
        orders.map((row, index) => [`OR${String(index + 1).padStart(7, '0')}`, row.customerId, row.productId, String(row.quantity), row.unitPrice.toFixed(2), row.orderDate])
    );
    const customersCsv = buildCsv(
        ['customerId', 'organisationId', 'industryId', 'sizeTier', 'locationId', 'startDate'],
        customers.map((customer) => [customer.id, customer.organisationId, customer.industryId, customer.sizeTier, customer.locationId, customer.startDate])
    );
    const serviceCallIdsByKey = new Map(serviceCalls.map((row, index) => [row.key, `SC${String(index + 1).padStart(7, '0')}`]));
    const serviceCallsCsv = buildCsv(
        ['serviceCallId', 'customerId', 'productId', 'personId', 'severityId', 'openedDate', 'resolvedDate', 'visitCount', 'satisfactionScore', 'previousServiceCallId'],
        serviceCalls.map((row) => [
            serviceCallIdsByKey.get(row.key) ?? '',
            row.customerId,
            row.productId,
            row.personId,
            row.severityId,
            row.openedDate,
            row.resolvedDate,
            row.visitCount,
            row.satisfactionScore,
            serviceCallIdsByKey.get(row.previousKey) ?? ''
        ])
    );
    const coursesCsv = buildCsv(
        ['courseId', 'name', 'productFamilyId', 'durationHours', 'validityMonths'],
        courses.map((course) => [course.id, course.name, course.familyId, String(course.durationHours), course.validityMonths === undefined ? '' : String(course.validityMonths)])
    );
    const trainingRecordsCsv = buildCsv(
        ['trainingRecordId', 'personId', 'courseId', 'completionDate', 'expiryDate', 'score'],
        trainingRecords.map((row, index) => [`TR${String(index + 1).padStart(7, '0')}`, row.personId, row.courseId, row.completionDate, row.expiryDate, String(row.score)])
    );

    await fs.mkdir(CRM_DIRECTORY, { recursive: true });
    await fs.mkdir(ERP_DIRECTORY, { recursive: true });
    await fs.mkdir(LEARNING_DIRECTORY, { recursive: true });
    await fs.writeFile(`${CRM_DIRECTORY}/customers.csv`, customersCsv, 'utf8');
    await fs.writeFile(`${CRM_DIRECTORY}/serviceCalls.csv`, serviceCallsCsv, 'utf8');
    await fs.writeFile(`${ERP_DIRECTORY}/products.csv`, productsCsv, 'utf8');
    await fs.writeFile(`${ERP_DIRECTORY}/orders.csv`, ordersCsv, 'utf8');
    await fs.writeFile(`${LEARNING_DIRECTORY}/courses.csv`, coursesCsv, 'utf8');
    await fs.writeFile(`${LEARNING_DIRECTORY}/trainingRecords.csv`, trainingRecordsCsv, 'utf8');
    await writeOrganisations(customers);

    console.info(
        `✅ Generated ${customers.length} customers, ${orders.length} orders, ${serviceCalls.length} service calls and ${trainingRecords.length} training records for ${engineers.length} service engineers.`
    );
}

function buildEngineers(employmentRows: EmploymentRow[], locationIdByPersonId: Map<string, string>): Engineer[] {
    return employmentRows
        .filter((row) => drawFraction(`serviceEngineer:${row.personId}`) < ENGINEER_SHARE)
        .map((row) => ({
            certificationsByFamilyId: new Map<string, Certification[]>(),
            hireDate: row.hireDate,
            locationId: locationIdByPersonId.get(row.personId) ?? '',
            personId: row.personId,
            skill: drawFloat(`engineerSkill:${row.personId}`, { max: 0.05, min: -0.05 }),
            terminationDate: row.terminationDate
        }));
}

// Builds every engineer's training up to the day they left, or today, and notes each engineer's certifications. An
// engineer takes Service Fundamentals soon after joining, then most of the product certifications over the next couple
// of years, and renews some of them.
function buildTrainingRecords(engineers: Engineer[], today: string): TrainingRecordRow[] {
    const rows: TrainingRecordRow[] = [];
    for (const engineer of engineers) {
        const { hireDate, personId } = engineer;
        const lastDate = engineer.terminationDate === '' ? today : engineer.terminationDate;
        for (const course of courses) {
            if (course.familyId === '') {
                const completionDate = addDays(hireDate, drawInt(`fundamentalsDays:${personId}`, { max: 60, min: 7 }));
                const score = drawInt(`courseScore:${personId}:${course.id}:0`, { max: 100, min: 70 });
                if (completionDate <= lastDate) rows.push({ completionDate, courseId: course.id, expiryDate: '', personId, score });
                continue;
            }
            if (drawFraction(`takesCourse:${personId}:${course.id}`) >= 0.8) continue;

            // A certification cannot be taken before the family's first product is launched.
            const familyLaunchDate = products
                .filter((product) => product.familyId === course.familyId)
                .map((product) => product.launchDate)
                .toSorted(compareText)[0];
            const firstDate = addDays(hireDate, drawInt(`firstCourseDays:${personId}:${course.id}`, { max: 900, min: 30 }));
            const availableDate = addDays(familyLaunchDate ?? hireDate, drawInt(`courseAvailableDays:${personId}:${course.id}`, { max: 180, min: 0 }));
            let completionDate = firstDate > availableDate ? firstDate : availableDate;
            const certifications: Certification[] = [];
            for (let attempt = 0; completionDate <= lastDate; attempt += 1) {
                const score = drawInt(`courseScore:${personId}:${course.id}:${attempt}`, { max: 100, min: 70 });
                certifications.push({ completionDate, score });
                rows.push({ completionDate, courseId: course.id, expiryDate: addMonths(completionDate, CERTIFICATION_VALIDITY_MONTHS), personId, score });
                if (drawFraction(`renewsCourse:${personId}:${course.id}:${attempt}`) >= 0.65) break;
                completionDate = addDays(completionDate, drawInt(`renewalDays:${personId}:${course.id}:${attempt}`, { max: 1000, min: 540 }));
            }
            engineer.certificationsByFamilyId.set(course.familyId, certifications);
        }
    }
    return rows.sort(
        (left, right) => compareText(left.completionDate, right.completionDate) || compareText(left.personId, right.personId) || compareText(left.courseId, right.courseId)
    );
}

// Shares the customers out over the months in proportion to the company's size, so it wins customers as it grows.
function buildNewCustomerCounts(monthCount: number): number[] {
    const weights = Array.from({ length: monthCount }, (_, monthIndex) => baseTrend(monthIndex, monthCount - 1));
    const totalWeight = weights.reduce((total, weight) => total + weight, 0);
    const counts: number[] = [];
    let cumulativeWeight = 0;
    let assignedCount = 0;
    for (const weight of weights) {
        cumulativeWeight += weight;
        const cumulativeCount = Math.round((cumulativeWeight / totalWeight) * CUSTOMER_COUNT);
        counts.push(cumulativeCount - assignedCount);
        assignedCount = cumulativeCount;
    }
    return counts;
}

// A customer is served by one of the company's locations, and its name is in one of that location's languages. A name
// already taken is drawn again, so no two customers share one.
function buildCustomer(sequence: number, monthEntry: MonthEntry, customerNames: Set<string>): Customer {
    const id = `C${String(sequence).padStart(5, '0')}`;
    const locationId = drawWeighted(`customerLocation:${id}`, locationsWeighted);
    const location = locationsById.get(locationId);
    if (location === undefined) throw new Error(`Unknown location '${locationId}' assigned to '${id}'.`);
    const localeKey = drawWeighted(`customerLocale:${id}`, location.locales);
    const localeFaker = localesByKey[localeKey];
    if (localeFaker === undefined) throw new Error(`Unknown locale '${localeKey}' assigned to '${id}'.`);
    let name = '';
    for (let attempt = 0; name === '' || customerNames.has(name); attempt += 1) {
        localeFaker.seed(drawInt(`customerFakerSeed:${id}:${attempt}`, { max: 2_147_483_647, min: 0 }));
        name = localeFaker.company.name();
    }
    customerNames.add(name);
    return {
        goodwill: 1,
        id,
        industryId: drawWeighted(`customerIndustry:${id}`, industriesWeighted),
        locationId,
        name,
        organisationId: `O${String(sequence + 1).padStart(3, '0')}`, // 'O001' is the employer.
        sizeTier: drawWeighted(`customerSizeTier:${id}`, customerSizeTiersWeighted),
        startDate: formatDate(randomDateInMonth(monthEntry, id, 'customerStartDay')),
        unitsByProductId: new Map<string, number>()
    };
}

// Places one order for one product. A customer often buys more of what it already has. Cheap products sell in larger
// numbers, and a small customer rarely buys the most expensive ones.
function placeOrder(customer: Customer, key: string, orderDate: string): OrderRow {
    const launchedProducts = products.filter((product) => product.launchDate <= orderDate);
    const ownedProducts = launchedProducts.filter((product) => customer.unitsByProductId.has(product.id));
    const product =
        ownedProducts.length > 0 && drawFraction(`reorders:${key}`) < 0.55
            ? drawWeighted(
                  `reorderProduct:${key}`,
                  ownedProducts.map((ownedProduct): [number, Product] => [1, ownedProduct])
              )
            : drawWeighted(
                  `orderProduct:${key}`,
                  launchedProducts.map((launchedProduct): [number, Product] => [productAppeal(launchedProduct, customer.sizeTier), launchedProduct])
              );
    const [minQuantity, maxQuantity] = quantityRange(product, customer.sizeTier);
    const quantity = drawInt(`orderQuantity:${key}`, { max: maxQuantity, min: minQuantity });
    customer.unitsByProductId.set(product.id, (customer.unitsByProductId.get(product.id) ?? 0) + quantity);
    const unitPrice = Math.round(product.unitPrice * (1 - PRICE_DISCOUNTS[customer.sizeTier]) * 100) / 100;
    return { customerId: customer.id, key, orderDate, productId: product.id, quantity, unitPrice };
}

function productAppeal(product: Product, sizeTier: CustomerSizeTier): number {
    if (product.unitPrice < 1000) return 5;
    if (product.unitPrice < 10_000) return 3;
    return sizeTier === 'small' ? 0.4 : 1.5;
}

function quantityRange(product: Product, sizeTier: CustomerSizeTier): [number, number] {
    if (product.unitPrice < 1000) return { large: [20, 120], medium: [5, 30], small: [2, 10] }[sizeTier] as [number, number];
    if (product.unitPrice < 10_000) return { large: [4, 20], medium: [2, 8], small: [1, 3] }[sizeTier] as [number, number];
    return { large: [1, 5], medium: [1, 2], small: [1, 1] }[sizeTier] as [number, number];
}

// Draws this month's faults in what the customer has. The more units it has, and the more complex they are, the more
// faults there are.
function drawFaults(customer: Customer, monthEntry: MonthEntry): PendingServiceCall[] {
    const faultWeights = products
        .filter((product) => customer.unitsByProductId.has(product.id))
        .map((product): [number, Product] => [(customer.unitsByProductId.get(product.id) ?? 0) * MONTHLY_FAULT_RATES[product.complexityId], product]);
    if (faultWeights.length === 0) return [];
    const expectedFaultCount = Math.min(
        MAX_MONTHLY_FAULTS,
        faultWeights.reduce((total, [weight]) => total + weight, 0)
    );
    const faultCount = drawPoisson(`faultCount:${customer.id}:${monthEntry.index}`, expectedFaultCount);
    return Array.from({ length: faultCount }, (_, faultIndex) => {
        const key = `${customer.id}:${monthEntry.index}:${faultIndex}`;
        return {
            customer,
            key,
            openedDate: formatDate(randomDateInMonth(monthEntry, key, 'serviceCallDay')),
            previousKey: '',
            product: drawWeighted(`faultProduct:${key}`, faultWeights),
            repeatDepth: 0
        };
    });
}

// Sends an engineer to a service call and records how it went. Returns the next call when the fault comes back.
//
// The chance of a fix on the first visit rises with the engineer's certification on the product's family, most of all
// on complex products, and with their time in the job. It falls for a severe fault. A call that needs more visits takes
// longer, pleases the customer less, and is more likely to come back. All of these lower the customer's goodwill, and
// with it their later orders.
function attendServiceCall(serviceCall: PendingServiceCall, engineers: Engineer[], today: string, serviceCalls: ServiceCallRow[]): PendingServiceCall | undefined {
    const { customer, key, openedDate, previousKey, product, repeatDepth } = serviceCall;
    const { complexityId, familyId } = product;

    // The dispatcher prefers an engineer at the customer's location, and one with a current certification.
    const activeEngineers = engineers.filter((engineer) => engineer.hireDate <= openedDate && (engineer.terminationDate === '' || engineer.terminationDate >= openedDate));
    const localEngineers = activeEngineers.filter((engineer) => engineer.locationId === customer.locationId);
    const candidates = localEngineers.length > 0 ? localEngineers : activeEngineers;
    if (candidates.length === 0) return undefined; // In the company's first months there may be no engineer to send.
    const engineer = drawWeighted(
        `engineer:${key}`,
        candidates.map((candidate): [number, Engineer] => [hasCurrentCertification(candidate, familyId, openedDate) ? 3 : 1, candidate])
    );

    const severityId = drawWeighted(`severity:${key}`, severitiesWeighted);
    const strength = certificationStrength(engineer, familyId, openedDate);
    const tenureMonths = daysBetween(engineer.hireDate, openedDate) / 30.44;
    const firstVisitFixRate = clamp(
        BASE_FIRST_VISIT_FIX_RATES[complexityId] +
            engineer.skill +
            (Math.min(tenureMonths, 60) / 60) * 0.08 +
            CERTIFICATION_FIX_BOOSTS[complexityId] * strength -
            SEVERITY_FIX_PENALTIES[severityId],
        0.15,
        0.97
    );
    const visitCount =
        drawFraction(`firstVisitFix:${key}`) < firstVisitFixRate
            ? 1
            : drawWeighted(`visitCount:${key}`, [
                  [75, 2],
                  [20, 3],
                  [5, 4]
              ]);
    let resolutionDays = drawInt(`resolutionDays:${key}`, { max: SEVERITY_MAX_RESOLUTION_DAYS[severityId], min: 0 });
    for (let visit = 2; visit <= visitCount; visit += 1) resolutionDays += drawInt(`returnVisitDays:${key}:${visit}`, { max: 7, min: 2 });
    const resolvedDate = addDays(openedDate, resolutionDays);

    const row: ServiceCallRow = {
        customerId: customer.id,
        key,
        openedDate,
        personId: engineer.personId,
        previousKey,
        productId: product.id,
        resolvedDate: '',
        satisfactionScore: '',
        severityId,
        visitCount: ''
    };
    serviceCalls.push(row);
    if (resolvedDate > today) return undefined; // Still open, so there is no outcome to record yet.

    row.resolvedDate = resolvedDate;
    row.visitCount = String(visitCount);
    // About half of customers answer the survey after a call.
    if (drawFraction(`surveyed:${key}`) < 0.55) {
        const noise = drawFloat(`satisfactionNoise:${key}`, { max: 0.8, min: -0.8 });
        row.satisfactionScore = String(Math.round(clamp(4.7 - 0.9 * (visitCount - 1) - 0.08 * resolutionDays - (repeatDepth > 0 ? 0.6 : 0) + noise, 1, 5)));
    }
    customer.goodwill = clamp(customer.goodwill + (visitCount === 1 ? 0.015 : -0.03 * (visitCount - 1)) - (repeatDepth > 0 ? 0.06 : 0), 0.25, 1.25);

    if (repeatDepth >= MAX_REPEAT_DEPTH) return undefined;
    const repeatRate = 0.03 + (visitCount > 1 ? 0.04 : 0) + UNCERTIFIED_REPEAT_RATES[complexityId] * (1 - Math.min(1, strength));
    if (drawFraction(`repeats:${key}`) >= repeatRate) return undefined;
    const repeatDate = addDays(resolvedDate, drawInt(`repeatDays:${key}`, { max: 28, min: 3 }));
    return repeatDate > today ? undefined : { customer, key: `${key}:repeat`, openedDate: repeatDate, previousKey: key, product, repeatDepth: repeatDepth + 1 };
}

// The engineer's latest certification on a product family by a date, if they have one.
function findCertification(engineer: Engineer, familyId: string, date: string): Certification | undefined {
    return engineer.certificationsByFamilyId.get(familyId)?.findLast((certification) => certification.completionDate <= date);
}

function hasCurrentCertification(engineer: Engineer, familyId: string, date: string): boolean {
    const certification = findCertification(engineer, familyId, date);
    return certification !== undefined && date <= addMonths(certification.completionDate, CERTIFICATION_VALIDITY_MONTHS);
}

// How much a certification helps on a date: nothing without one, and more for a higher score. It helps in full for a
// year, then fades over the next two years to about a third, where it stays, because some of what was learnt is kept.
function certificationStrength(engineer: Engineer, familyId: string, date: string): number {
    const certification = findCertification(engineer, familyId, date);
    if (certification === undefined) return 0;
    const monthsSince = daysBetween(certification.completionDate, date) / 30.44;
    const freshness = monthsSince <= 12 ? 1 : Math.max(0.35, 1 - ((monthsSince - 12) / 24) * 0.65);
    return freshness * (0.8 + (0.4 * (certification.score - 70)) / 30);
}

// Draws a count of events in a period, given how many are expected.
function drawPoisson(key: string, expectedCount: number): number {
    const fraction = drawFraction(key);
    let probability = Math.exp(-expectedCount);
    let cumulativeProbability = probability;
    let count = 0;
    while (fraction > cumulativeProbability && count < 60) {
        count += 1;
        probability *= expectedCount / count;
        cumulativeProbability += probability;
    }
    return count;
}

function parseDate(date: string): Date {
    return new Date(`${date}T00:00:00Z`);
}

function addDays(date: string, days: number): string {
    return formatDate(new Date(parseDate(date).getTime() + days * MILLISECONDS_PER_DAY));
}

function addMonths(date: string, months: number): string {
    const parsedDate = parseDate(date);
    return formatDate(new Date(Date.UTC(parsedDate.getUTCFullYear(), parsedDate.getUTCMonth() + months, parsedDate.getUTCDate())));
}

function daysBetween(startDate: string, endDate: string): number {
    return (parseDate(endDate).getTime() - parseDate(startDate).getTime()) / MILLISECONDS_PER_DAY;
}

function monthIndexFor(date: string): number {
    const parsedDate = parseDate(date);
    return (parsedDate.getUTCFullYear() - START_YEAR) * 12 + parsedDate.getUTCMonth() - START_MONTH;
}

// Orders text by its characters, not by a language's rules, so the generated files are the same on every machine.
function compareText(left: string, right: string): number {
    if (left === right) return 0;
    return left < right ? -1 : 1;
}
