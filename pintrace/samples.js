const samples={
  "base": "[\nJ1\nHDR-1x4\nUART\n]\n(\nGND\nJ1-1\nU1-4 MCU-4 Power\nC1-2 C-2 Passive\n)\n(\n3V3\nJ1-2\nC1-1\nU1-1\n)\n(\nTX\nJ1-3\nU1-2\n)\n(\nRX\nJ1-4\nU1-3\n)\n",
  "merged": "(\nGND\nJ1-1\nC1-2\nU1-4\nU1-1\nC1-1\nJ1-2\n)\n(\nTX\nJ1-3\nU1-2\n)\n(\nRX\nJ1-4\nU1-3\n)\n",
  "renamed": "(\nGND\nC1-2\nU1-4\nJ1-1\n)\n(\n3V3\nU1-1\nJ1-2\nC1-1\n)\n(\nUART_TX\nU1-2\nJ1-3\n)\n(\nRX\nU1-3\nJ1-4\n)\n",
  "swap": "(\nRX\nJ1-3\nU1-3\n)\n(\nTX\nJ1-4\nU1-2\n)\n(\n3V3\nU1-1\nC1-1\nJ1-2\n)\n(\nGND\nC1-2\nU1-4\nJ1-1\n)\n",
  "planned": "[\nJ1\nHDR-1x4\nUART\n]\n(\nGND\nJ1-1\nU1-4 MCU-4 Power\nC1-2 C-2 Passive\n)\n(\n3V3\nJ1-2\nC1-1\nU1-1\n)\n(\nTX\nTP1-1\nJ1-3\nU1-2\n)\n(\nRX\nJ1-4\nU1-3\n)\n",
  "mixed": "(\nRX\nJ1-3\nU1-3\n)\n(\nTX\nTP1-1\nJ1-4\nU1-2\n)\n(\n3V3\nU1-1\nC1-1\nJ1-2\n)\n(\nGND\nC1-2\nU1-4\nJ1-1\n)\n"
};
