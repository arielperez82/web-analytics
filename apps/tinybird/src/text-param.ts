type TextParam = {
  readonly name: string;
  readonly description: string;
  readonly required?: boolean;
};

export const textParamSql = ({ name, description, required = false }: TextParam): string =>
  `{{ sql_unescape(String(${name}, description="${description}"${required ? ", required=True" : ""}), '%') }}`;
