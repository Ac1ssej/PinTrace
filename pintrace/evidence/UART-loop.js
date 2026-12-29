'use strict';
const uartRecord={
  "schema": "pintrace.uart/v1",
  "intent": "保护 J1，允许在 TX 上新增 TP1-1，要求物理铜连通",
  "contractFingerprint": "f14ded13",
  "stages": [
    {
      "key": "baseline",
      "previous": null,
      "version": "4.1.128",
      "drc": {
        "state": "passed",
        "totalCount": 0,
        "failedItems": 0,
        "types": []
      },
      "ratlines": 0,
      "hasMore": false,
      "logical": "same",
      "wireCount": 4,
      "connected": 2,
      "verdict": "PASS",
      "exit": 0,
      "accepted": [],
      "swaps": [],
      "schematic": {
        "J1-3": "TX",
        "J2-1": "TX",
        "J1-4": "RX",
        "J2-2": "RX"
      },
      "pads": [
        [
          "J1-1",
          "",
          400,
          200,
          true
        ],
        [
          "J1-2",
          "",
          400,
          300,
          true
        ],
        [
          "J1-3",
          "TX",
          400,
          400,
          true
        ],
        [
          "J1-4",
          "RX",
          400,
          500,
          true
        ],
        [
          "J2-1",
          "TX",
          1600,
          400,
          true
        ],
        [
          "J2-2",
          "RX",
          1600,
          500,
          true
        ],
        [
          "J2-3",
          "",
          1600,
          600,
          true
        ]
      ],
      "routes": [
        [
          "TX",
          1,
          1600,
          400,
          400,
          400,
          10
        ],
        [
          "RX",
          2,
          400,
          500,
          1600,
          500,
          10
        ]
      ],
      "boardSHA256": "0d94dd41d9f116e428dd3cd7b1df1ca65cf51b5a6c832274682784924e95f53e",
      "sheetSHA256": "920da286c5b1a2fe02f01695a1229daa026012214cde228dda2990595dbe9d4b",
      "netSHA256": "9ad429d0893c09c4f1be70f45974ba06a9b4f64f582bd576baef72d645b4dbd3"
    },
    {
      "key": "planned",
      "previous": null,
      "version": "4.1.128",
      "drc": {
        "state": "passed",
        "totalCount": 0,
        "failedItems": 0,
        "types": []
      },
      "ratlines": 0,
      "hasMore": false,
      "logical": "same",
      "wireCount": 5,
      "connected": 2,
      "verdict": "PASS",
      "exit": 0,
      "accepted": [
        {
          "code": "ALLOWED_ADD",
          "pin": "TP1-1",
          "net": "TX"
        }
      ],
      "swaps": [],
      "schematic": {
        "TP1-1": "TX",
        "J1-3": "TX",
        "J2-1": "TX",
        "J1-4": "RX",
        "J2-2": "RX"
      },
      "pads": [
        [
          "J1-1",
          "",
          400,
          200,
          true
        ],
        [
          "J1-2",
          "",
          400,
          300,
          true
        ],
        [
          "J1-3",
          "TX",
          400,
          400,
          true
        ],
        [
          "J1-4",
          "RX",
          400,
          500,
          true
        ],
        [
          "J2-1",
          "TX",
          1600,
          400,
          true
        ],
        [
          "J2-2",
          "RX",
          1600,
          500,
          true
        ],
        [
          "J2-3",
          "",
          1600,
          600,
          true
        ],
        [
          "TP1-2",
          "",
          1000,
          434.0801,
          false
        ],
        [
          "TP1-1",
          "TX",
          1000,
          400.0001,
          false
        ]
      ],
      "routes": [
        [
          "TX",
          1,
          400,
          400,
          1000,
          400,
          10
        ],
        [
          "TX",
          1,
          1000,
          400,
          1600,
          400,
          10
        ],
        [
          "RX",
          2,
          400,
          500,
          1600,
          500,
          10
        ]
      ],
      "boardSHA256": "e048caa8eb5ae3f92b255e76fa17706bc02392cea507859a2ec10c2520c58a89",
      "sheetSHA256": "a0c6eee101a9e2a9364f53d9a9c0b862da000fa061a6ddc70a2e75382f93421e",
      "netSHA256": "665179d6c921f9902a4f73d28ca7a8f8b5752a09dd0186fac3571f3366a214b9"
    },
    {
      "key": "swapped",
      "previous": "planned",
      "version": "4.1.128",
      "drc": {
        "state": "passed",
        "totalCount": 0,
        "failedItems": 0,
        "types": []
      },
      "ratlines": 0,
      "hasMore": false,
      "logical": "same",
      "wireCount": 5,
      "connected": 2,
      "verdict": "FAIL",
      "exit": 4,
      "accepted": [],
      "swaps": [
        {
          "pins": [
            "J1-3",
            "J1-4"
          ],
          "nets": [
            "RX",
            "TX"
          ]
        }
      ],
      "schematic": {
        "TP1-1": "TX",
        "J1-4": "TX",
        "J2-1": "TX",
        "J1-3": "RX",
        "J2-2": "RX"
      },
      "pads": [
        [
          "J1-1",
          "",
          400,
          200,
          true
        ],
        [
          "J1-2",
          "",
          400,
          300,
          true
        ],
        [
          "J1-3",
          "RX",
          400,
          400,
          true
        ],
        [
          "J1-4",
          "TX",
          400,
          500,
          true
        ],
        [
          "J2-1",
          "TX",
          1600,
          400,
          true
        ],
        [
          "J2-2",
          "RX",
          1600,
          500,
          true
        ],
        [
          "J2-3",
          "",
          1600,
          600,
          true
        ],
        [
          "TP1-2",
          "",
          1000,
          434.0801,
          false
        ],
        [
          "TP1-1",
          "TX",
          1000,
          400.0001,
          false
        ]
      ],
      "routes": [
        [
          "TX",
          1,
          400,
          500,
          500,
          400,
          10
        ],
        [
          "TX",
          1,
          500,
          400,
          1000,
          400,
          10
        ],
        [
          "TX",
          1,
          1000,
          400,
          1600,
          400,
          10
        ],
        [
          "RX",
          2,
          400,
          400,
          500,
          500,
          10
        ],
        [
          "RX",
          2,
          500,
          500,
          1600,
          500,
          10
        ]
      ],
      "boardSHA256": "91d1f38b68103d551e33fd35a968d5993c2fb514c40f0181fc1a771fb24b0103",
      "sheetSHA256": "01796c43e3620e214abfad71d6b47a2f73755f53febc3665149e87dc98b06adf",
      "netSHA256": "c7351b1c300485aa25787c609b3338f356bd4d1b4d870d07bb5b1ea8673db814"
    },
    {
      "key": "repaired",
      "previous": "swapped",
      "version": "4.1.128",
      "drc": {
        "state": "passed",
        "totalCount": 0,
        "failedItems": 0,
        "types": []
      },
      "ratlines": 0,
      "hasMore": false,
      "logical": "same",
      "wireCount": 5,
      "connected": 2,
      "verdict": "PASS",
      "exit": 0,
      "accepted": [
        {
          "code": "ALLOWED_ADD",
          "pin": "TP1-1",
          "net": "TX"
        }
      ],
      "swaps": [],
      "schematic": {
        "TP1-1": "TX",
        "J1-3": "TX",
        "J2-1": "TX",
        "J1-4": "RX",
        "J2-2": "RX"
      },
      "pads": [
        [
          "J1-1",
          "",
          400,
          200,
          true
        ],
        [
          "J1-2",
          "",
          400,
          300,
          true
        ],
        [
          "J1-3",
          "TX",
          400,
          400,
          true
        ],
        [
          "J1-4",
          "RX",
          400,
          500,
          true
        ],
        [
          "J2-1",
          "TX",
          1600,
          400,
          true
        ],
        [
          "J2-2",
          "RX",
          1600,
          500,
          true
        ],
        [
          "J2-3",
          "",
          1600,
          600,
          true
        ],
        [
          "TP1-2",
          "",
          1000,
          434.0801,
          false
        ],
        [
          "TP1-1",
          "TX",
          1000,
          400.0001,
          false
        ]
      ],
      "routes": [
        [
          "TX",
          1,
          400,
          400,
          1000,
          400,
          10
        ],
        [
          "TX",
          1,
          1000,
          400,
          1600,
          400,
          10
        ],
        [
          "RX",
          2,
          400,
          500,
          1600,
          500,
          10
        ]
      ],
      "boardSHA256": "d0cb43ab67044cf9d1170fce6283cbf001254cfc9125c1dd636137b8bc3caa3f",
      "sheetSHA256": "76c2607432bce6c26c3427d19dc5f63bab30fb845269c8d219b30489e8676d32",
      "netSHA256": "665179d6c921f9902a4f73d28ca7a8f8b5752a09dd0186fac3571f3366a214b9"
    }
  ]
};
if(typeof module!=='undefined')module.exports=uartRecord;
