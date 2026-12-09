"""Gera os JSON de exemplo (dados 100% fictícios) no formato que o ERP lê do Google Drive.

Uso:
    python gerar_dados_exemplo.py            # grava em dados_exemplo/
    python gerar_dados_exemplo.py --semente 7

Arquivos gerados (suba para a pasta de dados do Drive, mantendo as subpastas):
    maquinas/igrejas_nova.json     base de unidades para confirmar em Configurações › Base de igrejas
    maquinas/parque_maquinas.json  parque de máquinas de cartão (schema 2)
    sistema/usuarios.json          um administrador de exemplo (troque pelo seu e-mail antes de subir)

Qualquer semelhança com pessoas, unidades ou valores reais é coincidência.
"""
import argparse
import json
import random
from datetime import datetime, timedelta
from pathlib import Path

CIDADES = [
    ("SP", "São Paulo", "Sudeste"), ("SP", "Campinas", "Sudeste"), ("RJ", "Niterói", "Sudeste"),
    ("MG", "Uberlândia", "Sudeste"), ("PR", "Londrina", "Sul"), ("RS", "Pelotas", "Sul"),
    ("BA", "Feira de Santana", "Nordeste"), ("PE", "Caruaru", "Nordeste"), ("GO", "Anápolis", "Centro-Oeste"),
    ("PA", "Santarém", "Norte"), ("CE", "Sobral", "Nordeste"), ("SC", "Joinville", "Sul"),
]
BAIRROS = ["Centro", "Jardim América", "Vila Nova", "Parque das Flores", "Boa Vista", "Santa Luzia", "São José"]
RUAS = ["Rua das Palmeiras", "Avenida Brasil", "Rua Sete de Setembro", "Rua XV de Novembro", "Avenida Central", "Rua do Comércio"]
NOMES = ["Ana", "Bruno", "Carla", "Daniel", "Eduarda", "Felipe", "Gabriela", "Henrique", "Isabela", "João", "Larissa", "Marcos"]
SOBRENOMES = ["Silva", "Souza", "Oliveira", "Pereira", "Costa", "Rodrigues", "Almeida", "Lima", "Gomes", "Ribeiro"]
MODELOS = ["Modelo A1", "Modelo B2", "Modelo C3"]


def pessoa(r):
    return f"{r.choice(NOMES)} {r.choice(SOBRENOMES)}"


def meta(colecao, total, schema=1, extra=None):
    m = {"colecao": colecao, "schema": schema, "rev": 1, "atualizadoEm": datetime.now().isoformat(timespec="seconds"),
         "atualizadoPor": "exemplo@empresa.exemplo.com", "total": total}
    if extra:
        m.update(extra)
    return m


def gerar(r, n_unidades=40, n_maquinas=60):
    unidades = []
    for i in range(n_unidades):
        uf, cidade, regiao = r.choice(CIDADES)
        uid = 1000 + i * 7
        ativa = r.random() > 0.08
        unidades.append({
            "id": uid, "nome": f"{cidade.upper()}-{r.choice(BAIRROS).upper()}", "nomeFantasia": f"Unidade {uid}",
            "tipo": r.choice(["Sede regional", "Unidade", "Unidade", "Ponto de apoio"]),
            "endereco": f"{r.choice(RUAS)}, {r.randint(10, 2500)}", "bairro": r.choice(BAIRROS),
            "municipio": cidade, "uf": uf, "cep": f"{r.randint(10000, 99999)}-{r.randint(0, 999):03d}",
            "regiao": regiao, "subRegiao": f"{regiao} {r.randint(1, 3)}",
            "status": "Ativa" if ativa else "Inativa", "ativa": ativa,
            "telefone": f"(11) 9{r.randint(1000, 9999)}-{r.randint(1000, 9999)}",
            "responsavel": pessoa(r), "respFinanceiro": pessoa(r),
            "membros": r.randint(30, 900), "tipoImovel": r.choice(["Próprio", "Alugado", "Cedido"]),
        })
    igrejas = {"_meta": meta("igrejas", len(unidades), extra={"geradoEm": datetime.now().isoformat(timespec="seconds"),
                                                                   "origem": "gerar_dados_exemplo.py"}),
               "registros": unidades}

    ativas = [u for u in unidades if u["ativa"]]
    inicio = datetime(2025, 1, 6)
    maquinas = []
    for i in range(n_maquinas):
        u = r.choice(ativas)
        pdv = 100 + i
        quando = (inicio + timedelta(days=r.randint(0, 600))).isoformat(timespec="seconds")
        maquinas.append({
            "id": f"MAQ-{pdv:05d}", "serie": f"EX{r.randint(10, 99)}{r.randint(10**7, 10**8 - 1)}", "pdv": pdv,
            "modelo": r.choice(MODELOS), "igrejaId": u["id"], "situacao": "ativa", "ativo": True,
            "trocaId": None, "trocaEntradaId": None, "pdvAnteriores": [], "obs": "",
            "historico": [{"em": quando, "por": "exemplo@empresa.exemplo.com", "acao": "cadastro", "mudancas": [], "motivo": ""}],
            "origem": "exemplo", "criadoEm": quando, "criadoPor": "exemplo@empresa.exemplo.com",
        })
    parque = {"_meta": meta("maquinas", len(maquinas), schema=2), "registros": maquinas}
    admin = {"id": "voce@empresa.exemplo.com", "email": "voce@empresa.exemplo.com", "nome": "Administrador Exemplo",
             "ativo": True, "admin": True, "acessos": {}}
    usuarios = {"_meta": meta("usuarios", 1), "registros": [admin]}
    return {"maquinas/igrejas_nova.json": igrejas, "maquinas/parque_maquinas.json": parque, "sistema/usuarios.json": usuarios}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--destino", default="dados_exemplo")
    ap.add_argument("--semente", type=int, default=2026)
    a = ap.parse_args()
    r = random.Random(a.semente)
    for rel, obj in gerar(r).items():
        p = Path(a.destino) / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(obj, ensure_ascii=False, indent=1), encoding="utf-8")
        print("gravado", p, len(obj["registros"]), "registros")


if __name__ == "__main__":
    main()
