// Offline Agent replay history. Timestamps identify the batch, when recorded.
window.FILE16_HISTORY = {
  "archive": "wangzhan_ceshi_20261210.tar.gz",
  "model": "Qwen3.8-27B",
  "summary": {
    "total": 20,
    "passed": 16
  },
  "sourceSummary": "summary-20-qwen3.8-think-combined.json",
  "sourceSummarySha256": "88037e10df62dfb1b1118bfa2f99379cdc48d5362b3ab89df2e76d9711403a57",
  "cases": {
    "Q1": {
      "passed": true,
      "attempts": [
        {
          "batch": "初次运行",
          "startedAt": "2026-12-08T08:27:16Z",
          "passed": false,
          "status": "运行超时",
          "failedChecks": []
        },
        {
          "batch": "超时复跑",
          "startedAt": "2026-12-10T17:12:58Z",
          "passed": false,
          "status": "运行超时",
          "failedChecks": []
        },
        {
          "batch": "第二轮复核",
          "startedAt": "2026-12-10T17:45:37Z",
          "passed": true,
          "status": "已提交",
          "failedChecks": []
        }
      ],
      "comparisonPassed": true,
      "exactModel": false,
      "metrics": {
        "proxyObjective": {
          "reference": 193.1850611874843,
          "submitted": 193.18505380011638
        },
        "acTotalScore": {
          "reference": 194.47909721008034,
          "submitted": 194.47909741916885
        }
      },
      "checks": {
        "model_match": false,
        "status_match": true,
        "objective_match": true,
        "decisions_match": true,
        "physics_and_spec_match": true,
        "reported_match": true
      }
    },
    "Q2": {
      "passed": true,
      "attempts": [
        {
          "batch": "初次运行",
          "startedAt": "2026-12-08T08:27:16Z",
          "passed": true,
          "status": "已提交",
          "failedChecks": []
        }
      ],
      "comparisonPassed": true,
      "exactModel": true,
      "metrics": {
        "proxyObjective": {
          "reference": 189.1763513746854,
          "submitted": 189.1763513746854
        },
        "acTotalScore": {
          "reference": 190.4452158187844,
          "submitted": 190.4452158187844
        }
      },
      "checks": {
        "model_match": true,
        "status_match": true,
        "objective_match": true,
        "decisions_match": true,
        "physics_and_spec_match": true,
        "reported_match": true
      }
    },
    "Q3": {
      "passed": true,
      "attempts": [
        {
          "batch": "初次运行",
          "startedAt": "2026-12-08T08:27:16Z",
          "passed": false,
          "status": "达到运行限制",
          "failedChecks": [
            "目标值",
            "设备决策",
            "报告指标"
          ]
        },
        {
          "batch": "第二轮复核",
          "startedAt": "2026-12-10T17:45:37Z",
          "passed": true,
          "status": "已提交",
          "failedChecks": []
        }
      ],
      "comparisonPassed": true,
      "exactModel": false,
      "metrics": {
        "proxyObjective": {
          "reference": 191.5024074524247,
          "submitted": 191.50240230588165
        },
        "acTotalScore": {
          "reference": 192.80395985055696,
          "submitted": 192.80396067051757
        }
      },
      "checks": {
        "model_match": false,
        "status_match": true,
        "objective_match": true,
        "decisions_match": true,
        "physics_and_spec_match": true,
        "reported_match": true
      }
    },
    "Q4": {
      "passed": true,
      "attempts": [
        {
          "batch": "初次运行",
          "startedAt": "2026-12-08T08:27:16Z",
          "passed": false,
          "status": "达到运行限制",
          "failedChecks": [
            "设备决策",
            "报告指标"
          ]
        },
        {
          "batch": "第二轮复核",
          "startedAt": "2026-12-10T17:45:37Z",
          "passed": true,
          "status": "已提交",
          "failedChecks": []
        }
      ],
      "comparisonPassed": true,
      "exactModel": false,
      "metrics": {
        "proxyObjective": {
          "reference": 193.80103680892398,
          "submitted": 193.8010320867977
        },
        "acTotalScore": {
          "reference": 195.0981823320084,
          "submitted": 195.09831067905233
        }
      },
      "checks": {
        "model_match": false,
        "status_match": true,
        "objective_match": true,
        "decisions_match": true,
        "physics_and_spec_match": true,
        "reported_match": true
      }
    },
    "BAS-LOAD": {
      "passed": true,
      "attempts": [
        {
          "batch": "初次运行",
          "startedAt": "2026-12-08T08:27:16Z",
          "passed": true,
          "status": "已提交",
          "failedChecks": []
        }
      ],
      "comparisonPassed": true,
      "exactModel": true,
      "metrics": {
        "proxyObjective": {
          "reference": 190.5654778124929,
          "submitted": 190.5654778124929
        },
        "acTotalScore": {
          "reference": 191.60265268093303,
          "submitted": 191.60265268093303
        }
      },
      "checks": {
        "model_match": true,
        "status_match": true,
        "objective_match": true,
        "decisions_match": true,
        "physics_and_spec_match": true,
        "reported_match": true
      }
    },
    "BAS-VOLTAGE": {
      "passed": true,
      "attempts": [
        {
          "batch": "初次运行",
          "startedAt": "2026-12-08T08:27:16Z",
          "passed": true,
          "status": "已提交",
          "failedChecks": []
        }
      ],
      "comparisonPassed": true,
      "exactModel": true,
      "metrics": {
        "proxyObjective": {
          "reference": 188.9929747436852,
          "submitted": 188.9929747436852
        },
        "acTotalScore": {
          "reference": 190.26743178306953,
          "submitted": 190.26743178306953
        }
      },
      "checks": {
        "model_match": true,
        "status_match": true,
        "objective_match": true,
        "decisions_match": true,
        "physics_and_spec_match": true,
        "reported_match": true
      }
    },
    "BAS-RATING": {
      "passed": true,
      "attempts": [
        {
          "batch": "初次运行",
          "startedAt": "2026-12-08T08:27:16Z",
          "passed": true,
          "status": "已提交",
          "failedChecks": []
        }
      ],
      "comparisonPassed": true,
      "exactModel": true,
      "metrics": {
        "proxyObjective": {
          "reference": 188.9652609000458,
          "submitted": 188.9652609000458
        },
        "acTotalScore": {
          "reference": 190.27963825333657,
          "submitted": 190.27963825333657
        }
      },
      "checks": {
        "model_match": true,
        "status_match": true,
        "objective_match": true,
        "decisions_match": true,
        "physics_and_spec_match": true,
        "reported_match": true
      }
    },
    "C01": {
      "passed": true,
      "attempts": [
        {
          "batch": "初次运行",
          "startedAt": null,
          "passed": true,
          "status": "已提交",
          "failedChecks": []
        }
      ],
      "comparisonPassed": true,
      "exactModel": true,
      "metrics": {
        "proxyObjective": {
          "reference": 190.5654781528583,
          "submitted": 190.5654781528583
        },
        "acTotalScore": {
          "reference": 191.60265264619267,
          "submitted": 191.60265264619267
        }
      },
      "checks": {
        "model_match": true,
        "status_match": true,
        "objective_match": true,
        "decisions_match": true,
        "physics_and_spec_match": true,
        "reported_match": true
      }
    },
    "C02": {
      "passed": true,
      "attempts": [
        {
          "batch": "初次运行",
          "startedAt": "2026-12-08T08:27:16Z",
          "passed": true,
          "status": "已提交",
          "failedChecks": []
        }
      ],
      "comparisonPassed": true,
      "exactModel": true,
      "metrics": {
        "proxyObjective": {
          "reference": 190.536938993222,
          "submitted": 190.536938993222
        },
        "acTotalScore": {
          "reference": 191.6142753609637,
          "submitted": 191.6142753609637
        }
      },
      "checks": {
        "model_match": true,
        "status_match": true,
        "objective_match": true,
        "decisions_match": true,
        "physics_and_spec_match": true,
        "reported_match": true
      }
    },
    "C03": {
      "passed": true,
      "attempts": [
        {
          "batch": "初次运行",
          "startedAt": "2026-12-08T08:27:16Z",
          "passed": true,
          "status": "已提交",
          "failedChecks": [],
          "initialBatchReportedPass": false
        }
      ],
      "comparisonPassed": true,
      "exactModel": true,
      "metrics": {
        "proxyObjective": {
          "reference": 188.965260010969,
          "submitted": 188.96526111441767
        },
        "acTotalScore": {
          "reference": 190.27963882227306,
          "submitted": 190.27963882226953
        }
      },
      "checks": {
        "model_match": true,
        "status_match": true,
        "objective_match": true,
        "decisions_match": true,
        "physics_and_spec_match": true,
        "reported_match": true
      }
    },
    "C04": {
      "passed": true,
      "attempts": [
        {
          "batch": "初次运行",
          "startedAt": "2026-12-08T08:27:16Z",
          "passed": true,
          "status": "已提交",
          "failedChecks": []
        }
      ],
      "comparisonPassed": true,
      "exactModel": true,
      "metrics": {
        "proxyObjective": {
          "reference": 190.53693894892587,
          "submitted": 190.53693894892587
        },
        "acTotalScore": {
          "reference": 191.61427571953965,
          "submitted": 191.61427571953965
        }
      },
      "checks": {
        "model_match": true,
        "status_match": true,
        "objective_match": true,
        "decisions_match": true,
        "physics_and_spec_match": true,
        "reported_match": true
      }
    },
    "C05": {
      "passed": true,
      "attempts": [
        {
          "batch": "初次运行",
          "startedAt": "2026-12-08T08:27:16Z",
          "passed": true,
          "status": "已提交",
          "failedChecks": []
        }
      ],
      "comparisonPassed": true,
      "exactModel": false,
      "metrics": {
        "proxyObjective": {
          "reference": 194.7574427481135,
          "submitted": 194.75744288136377
        },
        "acTotalScore": {
          "reference": 195.81431678098548,
          "submitted": 195.81431895383594
        }
      },
      "checks": {
        "model_match": true,
        "status_match": true,
        "objective_match": true,
        "decisions_match": true,
        "physics_and_spec_match": true,
        "reported_match": true
      }
    },
    "C06": {
      "passed": false,
      "attempts": [
        {
          "batch": "初次运行",
          "startedAt": "2026-12-08T08:27:16Z",
          "passed": false,
          "status": "运行超时",
          "failedChecks": []
        },
        {
          "batch": "超时复跑",
          "startedAt": "2026-12-10T17:12:58Z",
          "passed": false,
          "status": "运行超时",
          "failedChecks": []
        },
        {
          "batch": "第二轮复核",
          "startedAt": "2026-12-10T17:45:37Z",
          "passed": false,
          "status": "运行超时",
          "failedChecks": []
        }
      ],
      "comparisonPassed": false,
      "exactModel": null,
      "metrics": {
        "proxyObjective": {
          "reference": 193.18506047023925,
          "submitted": null
        },
        "acTotalScore": {
          "reference": 194.4790972317242,
          "submitted": null
        }
      },
      "checks": {
        "model_match": null,
        "status_match": null,
        "objective_match": null,
        "decisions_match": null,
        "physics_and_spec_match": null,
        "reported_match": null
      }
    },
    "C07": {
      "passed": true,
      "attempts": [
        {
          "batch": "初次运行",
          "startedAt": "2026-12-08T08:27:16Z",
          "passed": true,
          "status": "已提交",
          "failedChecks": []
        }
      ],
      "comparisonPassed": true,
      "exactModel": false,
      "metrics": {
        "proxyObjective": {
          "reference": 190.75080402544637,
          "submitted": 190.7508063564891
        },
        "acTotalScore": {
          "reference": 191.78287265557918,
          "submitted": 191.78287264303248
        }
      },
      "checks": {
        "model_match": true,
        "status_match": true,
        "objective_match": true,
        "decisions_match": true,
        "physics_and_spec_match": true,
        "reported_match": true
      }
    },
    "C08": {
      "passed": true,
      "attempts": [
        {
          "batch": "初次运行",
          "startedAt": "2026-12-08T08:27:16Z",
          "passed": false,
          "status": "已提交",
          "failedChecks": [
            "目标值",
            "设备决策",
            "报告指标"
          ]
        },
        {
          "batch": "第二轮复核",
          "startedAt": "2026-12-10T17:45:37Z",
          "passed": true,
          "status": "已提交",
          "failedChecks": []
        }
      ],
      "comparisonPassed": true,
      "exactModel": true,
      "metrics": {
        "proxyObjective": {
          "reference": 189.17635099165844,
          "submitted": 189.17635099165844
        },
        "acTotalScore": {
          "reference": 190.44521820297996,
          "submitted": 190.44521820297996
        }
      },
      "checks": {
        "model_match": true,
        "status_match": true,
        "objective_match": true,
        "decisions_match": true,
        "physics_and_spec_match": true,
        "reported_match": true
      }
    },
    "C09": {
      "passed": true,
      "attempts": [
        {
          "batch": "初次运行",
          "startedAt": "2026-12-08T08:27:16Z",
          "passed": true,
          "status": "已提交",
          "failedChecks": []
        }
      ],
      "comparisonPassed": true,
      "exactModel": false,
      "metrics": {
        "proxyObjective": {
          "reference": 193.07467397480926,
          "submitted": 193.07467276313247
        },
        "acTotalScore": {
          "reference": 194.13910532576952,
          "submitted": 194.1391182859942
        }
      },
      "checks": {
        "model_match": false,
        "status_match": true,
        "objective_match": true,
        "decisions_match": true,
        "physics_and_spec_match": true,
        "reported_match": true
      }
    },
    "C10": {
      "passed": false,
      "attempts": [
        {
          "batch": "初次运行",
          "startedAt": "2026-12-08T08:27:16Z",
          "passed": false,
          "status": "达到运行限制",
          "failedChecks": [
            "目标值",
            "设备决策",
            "报告指标"
          ]
        },
        {
          "batch": "第二轮复核",
          "startedAt": "2026-12-10T17:45:37Z",
          "passed": false,
          "status": "已提交",
          "failedChecks": [
            "目标值",
            "设备决策",
            "报告指标"
          ]
        }
      ],
      "comparisonPassed": false,
      "exactModel": false,
      "metrics": {
        "proxyObjective": {
          "reference": 191.49906103802078,
          "submitted": 191.503329923965
        },
        "acTotalScore": {
          "reference": 193.1198037796178,
          "submitted": 193.1234292615766
        }
      },
      "checks": {
        "model_match": false,
        "status_match": true,
        "objective_match": false,
        "decisions_match": false,
        "physics_and_spec_match": true,
        "reported_match": false
      }
    },
    "C11": {
      "passed": true,
      "attempts": [
        {
          "batch": "初次运行",
          "startedAt": "2026-12-08T08:27:16Z",
          "passed": true,
          "status": "已提交",
          "failedChecks": []
        }
      ],
      "comparisonPassed": true,
      "exactModel": false,
      "metrics": {
        "proxyObjective": {
          "reference": 193.074673712705,
          "submitted": 193.0746707293645
        },
        "acTotalScore": {
          "reference": 194.13910586705944,
          "submitted": 194.13910483879144
        }
      },
      "checks": {
        "model_match": true,
        "status_match": true,
        "objective_match": true,
        "decisions_match": true,
        "physics_and_spec_match": true,
        "reported_match": true
      }
    },
    "C12": {
      "passed": false,
      "attempts": [
        {
          "batch": "初次运行",
          "startedAt": "2026-12-08T08:27:16Z",
          "passed": false,
          "status": "达到运行限制",
          "failedChecks": [
            "目标值",
            "设备决策",
            "报告指标"
          ]
        },
        {
          "batch": "第二轮复核",
          "startedAt": "2026-12-10T17:45:37Z",
          "passed": false,
          "status": "已提交",
          "failedChecks": [
            "目标值",
            "报告指标"
          ]
        }
      ],
      "comparisonPassed": false,
      "exactModel": false,
      "metrics": {
        "proxyObjective": {
          "reference": 193.80103716712318,
          "submitted": 163.8010366387758
        },
        "acTotalScore": {
          "reference": 195.09818234514114,
          "submitted": 195.0981917507947
        }
      },
      "checks": {
        "model_match": false,
        "status_match": true,
        "objective_match": false,
        "decisions_match": true,
        "physics_and_spec_match": true,
        "reported_match": false
      }
    },
    "C13": {
      "passed": false,
      "attempts": [
        {
          "batch": "初次运行",
          "startedAt": "2026-12-08T08:27:16Z",
          "passed": false,
          "status": "达到运行限制",
          "failedChecks": []
        },
        {
          "batch": "第二轮复核",
          "startedAt": "2026-12-10T17:45:37Z",
          "passed": false,
          "status": "运行超时",
          "failedChecks": []
        }
      ],
      "comparisonPassed": true,
      "exactModel": false,
      "metrics": {
        "proxyObjective": {
          "reference": 195.38191479962896,
          "submitted": 195.3819144404083
        },
        "acTotalScore": {
          "reference": 196.53644961021652,
          "submitted": 196.5364494748372
        }
      },
      "checks": {
        "model_match": true,
        "status_match": true,
        "objective_match": true,
        "decisions_match": true,
        "physics_and_spec_match": true,
        "reported_match": true
      }
    }
  }
};
